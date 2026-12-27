"""
core/streaming_chat_loop.py – Streaming variant of the chat orchestration.

Idea taken 1:1 from riko_project (server/llm/orchestrator.py): instead of waiting
for the complete LLM response (core/chat_loop.py#_call_llm uses
ai_client.get_response(), blocking), it streams via
ai_client.get_streaming_response() (Ollama stream:true - already exists
in ai/client.py#_ollama_stream, but was previously never used anywhere)
and splits it into ready-to-speak sentences via shared/stream_chunker.py. The
caller (chat_server/streaming.py) gets each chunk IMMEDIATELY once it is
ready and can start TTS+VRM per chunk instead of waiting for the whole text -
that is the latency gain (see chat_server/streaming.py for the
part that actually synthesizes/plays the chunks).

Note: a previous version checked the finished response here afterward
for emotional congruence and had it regenerated if necessary (EIRP). That was
removed without replacement during the rework to MemorySession, since it only
ran in blocking mode anyway; this note stayed here until just now, even though the
referenced method no longer existed at all.

Expects on self (like ChatLoopMixin), among others:
    self.is_initialized, self.initialization_error, self.ai_client,
    self._build_api_messages(), self._persist_turn(),
    self.load_conversation_history()
"""

from __future__ import annotations

import logging
import threading
import traceback
from collections.abc import Callable

from ..ai.exceptions import AIResponseError
from ..shared.stream_chunker import stream_chunks
from .exceptions import ChatError

logger = logging.getLogger("ai_system")


class StreamingChatLoopMixin:
    """Streaming counterpart to ChatLoopMixin. Only usable as a mixin of AISystem."""

    def chat_streaming(
        self,
        user_input: str,
        on_chunk: Callable[[str], None],
        *,
        cancel: threading.Event | None = None,
        spoken: list[str] | None = None,
        internal: bool = False,
    ) -> str:
        """Like ChatLoopMixin.chat(), but calls `on_chunk(text)` for every
        sentence-wise finished text block AS SOON AS it is available - instead
        of waiting for the complete response.

        `on_chunk` runs synchronously in the same thread (see
        chat_server/streaming.py: there the callback does TTS +
        POST /talk per chunk and deliberately blocks until the audio is done, so
        that two chunks do not overlap - exactly like riko_project's
        OrderedPlaybackWorker, only without its own queue/thread, because we
        already run in the turn's executor thread anyway, see
        chat_server/core.py#get_llm_response_streaming).

        Args:
            user_input: User input.
            on_chunk: Callback for every finished, speakable text chunk
                (incl. any [EMOTION:]/[EXPRESSION:]/[ANIMATION:] tags).
                Exceptions from it are logged but do NOT abort the turn
                (fail-soft: a single broken chunk should
                not swallow the rest of the response).
            cancel: Set from another thread to interrupt the reply.
            spoken: Filled by the caller with the sentences that were really played;
                after an interrupt only these go into the history.
            internal: The input is an instruction of the server, not a user message:
                only the reply is stored.
        Returns:
            The complete, raw response text (all chunks concatenated,
            incl. tags) - persisted 1:1 into the history, so that Nova's
            own tag/gesture style is preserved in future turns
            (see core/prompt_builder.py#_clean_history_assistant_text).

        Raises:
            ChatError: On an uninitialized system or unexpected
                errors (like chat()).
        """
        if not self.is_initialized:
            raise ChatError(f"System not initialized: {self.initialization_error}")

        user_input = user_input.strip()
        logger.debug(f"[chat-stream] User: {user_input[:60]}…")

        history = self.load_conversation_history()

        try:
            full_text = self._execute_streaming_chat_loop(user_input, on_chunk, cancel)
            if cancel is not None and cancel.is_set():
                heard = " ".join(spoken or []).strip()
                full_text = f"{heard} (interrupted)" if heard else "(interrupted before answering)"
            self._persist_turn(user_input, full_text, history, store_memory=True, internal=internal)
            return full_text
        except AIResponseError as e:
            logger.error(f"[chat-stream] AI Response failed: {e}")
            return "I'm experiencing technical difficulties."
        except Exception as e:
            logger.error(f"[chat-stream] Unexpected error: {e}\n{traceback.format_exc()}")
            raise ChatError("Streaming chat pipeline failed.") from e

    def _execute_streaming_chat_loop(
        self,
        user_input: str,
        on_chunk: Callable[[str], None],
        cancel: threading.Event | None = None,
    ) -> str:
        self._update_debug_state(last_api_request=None)
        history = self.load_conversation_history()
        api_msgs: list[dict[str, str]] = self._build_api_messages(user_input, history)

        chunks: list[str] = []
        token_stream = self.ai_client.get_streaming_response(api_msgs)

        def stopped() -> bool:
            return cancel is not None and cancel.is_set()

        def until_cancelled():
            for token in token_stream:
                if stopped():
                    return
                yield token

        try:
            for chunk in stream_chunks(until_cancelled()):
                if stopped():  # the unfinished rest of the sentence is dropped
                    break
                chunks.append(chunk)
                try:
                    on_chunk(chunk)
                except Exception as exc:
                    logger.warning(
                        "[chat-stream] on_chunk callback failed, turn continues anyway: %s",
                        exc,
                        exc_info=True,
                    )
        finally:
            # Closes the HTTP stream right away when the reply was interrupted.
            close = getattr(token_stream, "close", None)
            if callable(close):
                close()
            self._update_debug_state(last_api_request=self.ai_client.last_request)

        # Chunks are already delivered by stream_chunker without leading/trailing
        # whitespace - insert ONE space between them,
        # otherwise sentence ends without a separator merge in the history
        # ("...today?And you?").
        return " ".join(chunks)
