"""
core/prompt_builder.py – System-prompt and API-message construction.

Extracted from the former llm_system.py (God Object). PromptBuilderMixin
is inherited by core.system.AISystem (see there) and expects, among other
things, the following attributes on self:

    self.configs
    self.memory_session
    self._animation_names
    self._debug_state
    self._update_debug_state()
    self._extract_recent_pairs()
    self._current_session_history()
"""

from __future__ import annotations

import logging

from ..shared.beat_registry import build_beat_prompt, build_beat_tail_reminder, load_beat_config
from ..shared.custom_anim_catalog import build_custom_animation_prompt
from ..shared.motion_tags import MotionConfig, build_motion_prompt
from ..shared.vfx_catalog import (
    build_vfx_prompt,
    build_vfx_rule_prompt,
    build_vfx_tail_reminder,
)

logger = logging.getLogger("ai_system")


# ---------------------------------------------------------------------------
# Context relevance
# ---------------------------------------------------------------------------

_CONTEXT_RELEVANCE_INSTRUCTION = (
    "\n\nUse provided context (memories, knowledge, conversation history) "
    "ONLY if directly relevant to the current message. "
    "Ignore outdated, duplicate, or irrelevant information. "
    "Memories prefixed with '[earlier session]' happened in a PAST "
    "conversation, not in the current one — never treat them as something "
    "the user just repeated in this conversation."
)

_ONGOING_SESSION_NOTICE = (
    "\n\nThis conversation is ALREADY IN PROGRESS. The user/assistant "
    "messages that follow are the CURRENT session. Do not greet the user "
    "again and do not act as if you just met. The [earlier session] notes "
    "above belong to a past session."
)


# ---------------------------------------------------------------------------
# New session
# ---------------------------------------------------------------------------

_NEW_SESSION_NOTICE = (
    "\n\nThis is the start of a NEW conversation session. "
    "Any memories shown above are from previous sessions, not from this "
    "ongoing conversation — do not treat them as repeated behavior within "
    "this session."
)


# ---------------------------------------------------------------------------
# Output format
# ---------------------------------------------------------------------------


def _body_language_rules(motion_config, custom_catalog) -> str:
    """RULES-block lines for MOTION and CUSTOM tags. The detailed sections come far above
    (behind the long VFX list), so models that follow the RULES block best need them here too."""
    rules = ""
    if custom_catalog and any(custom_catalog.get(k) for k in ("clip", "sequence")):
        rules += (
            "\n* When one of the CUSTOM animations listed above fits the mood of the reply, "
            "add a [CUSTOM:type:name] tag with the name copied exactly (at most 2 per response)."
        )
    if motion_config:
        rules += (
            "\n* Add [MOTION:name] tags for small body-language beats (eye roll, head tilt) "
            "where they fit, and close each one with a second tag of the same name."
        )
    return rules


def _build_output_format(
    animation_names: list,
    vfx_catalog: dict | None = None,
    motion_config: MotionConfig | None = None,
    custom_catalog: dict | None = None,
    beat_mode: bool = False,
) -> str:
    """
    Builds the most unambiguous possible tag instruction for the LLM.

    Important:
    No placeholders like

        [EMOTION:<happy|calm> <0.1-1.0>]

    anymore.

    Such constructs are often interpreted as actual values or copied by
    smaller local models.

    Instead, concrete syntactic examples are used:

        [EMOTION:calm 0.8]
        [EXPRESSION:neutral 0.7]
    """

    if animation_names:
        # Taken over from riko_project (character_config.yaml, section
        # "INLINE TAGS"): there the LLM is explicitly NOT given an exact name
        # list to memorize; instead it is told "describe the gesture
        # naturally, the next matching value is matched automatically".
        # Nova had previously done the opposite (hard list + "don't
        # invent anything") - exactly that led on 2026-09-10 to an invented name
        # ("greeting_shake_hands"), because an RP-finetuned 8B model
        # improvises rather than restricting itself when told "must be exact".
        # The server-side matching (chat_server/animation_match.py) is
        # now built to be tailored exactly to free, natural terms
        # (alias/manifest text instead of the bare name) - so the
        # prompt instruction can be more relaxed without losing accuracy.
        anim_hint = (
            "\n* [ANIMATION:description] triggers one gesture at that exact point."
            "\n* Write a short, natural description of the gesture or "
            "movement (e.g. 'waves hello', 'nods', 'shrugs') - you do NOT "
            "need to know or use an exact animation name."
            "\n* Whatever you write is automatically matched to the closest "
            "available animation."
            "\n* Use at most ONE [ANIMATION:...] tag per response."
            "\n* If no gesture genuinely fits the moment, omit the "
            "animation tag entirely."
        )

    else:
        anim_hint = "\n* No animations are currently available.\n* Do not use [ANIMATION:...] tags."

    return (
        "\n\n### OUTPUT FORMAT ###"
        "\nWrite normal prose with the required control tags and voice cues."
        "\n"
        "\nEMOTION controls the overall speech emotion."
        "\nValid EMOTION values are ONLY:"
        "\nhappy"
        "\nangry"
        "\nsad"
        "\nafraid"
        "\ndisgusted"
        "\nmelancholic"
        "\nsurprised"
        "\ncalm"
        "\n"
        "\nValid EMOTION syntax:"
        "\n[EMOTION:calm 0.8]"
        "\nThe number must be between 0.1 and 1.0."
        "\n"
        "\nEMOTION RULE:"
        "\nUse exactly ONE EMOTION tag."
        "\nIt MUST be the very first thing in the response."
        "\nThere must be no text before the EMOTION tag."
        "\n"
        "\nEXPRESSION controls the VRM facial expression."
        "\nValid EXPRESSION values are ONLY:"
        "\nneutral"
        "\nhappy"
        "\nangry"
        "\nsad"
        "\nrelaxed"
        "\nsurprised"
        "\n"
        "\nValid EXPRESSION syntax:"
        "\n[EXPRESSION:neutral 0.7]"
        "\nThe number must be between 0.1 and 1.0."
        "\n"
        "\nEXPRESSION RULE:"
        "\nUse EXACTLY TWO EXPRESSION tags in every response."
        "\nPut the first EXPRESSION tag directly after the EMOTION tag."
        "\nPut the second EXPRESSION tag before the second sentence or before "
        "the second emotional beat. Never answer with only one EXPRESSION "
        "tag, even for a short reply."
        "\nA new [EXPRESSION:...] tag should appear right before the clause "
        "that needs the new expression."
        "\n"
        "\nIMPORTANT:"
        "\nNever use words such as majestic, smug, tease, intrigued, "
        "confident, playful, embarrassed, excited, or similar words as "
        "EMOTION or EXPRESSION values."
        "\nNever invent new EMOTION or EXPRESSION values. Put such nuance "
        "into a bracket delivery cue instead."
        "\nIf uncertain, use calm for EMOTION and neutral for EXPRESSION."
        f"{'' if beat_mode else build_vfx_prompt(vfx_catalog or {})}"
        f"{'' if beat_mode else build_motion_prompt(motion_config)}"
        f"{'' if beat_mode else build_custom_animation_prompt(custom_catalog)}"
        "\n"
        "\n### RULES ###"
        "\n* Respond ONLY with prose and the supported control tags."
        "\n* Do not output JSON."
        "\n* Do not explain the tag system."
        "\n* Do not use Markdown."
        "\n* Do not use emojis."
        "\n* EMOTION appears exactly once and is the first output."
        "\n* Exactly two EXPRESSION tags appear in every response."
        "\n* EMOTION and EXPRESSION values must come ONLY from their "
        "respective lists."
        "\n* Intensities must be decimal numbers from 0.1 to 1.0."
        "\n* Every response contains at least one bracket delivery cue AND "
        "at least one closed word-tag pair (<soft>...</soft>, "
        "<whisper>...</whisper>, etc.). Cues and word tags are voice-only "
        "and never spoken."
        + ("" if beat_mode else anim_hint)
        + (
            "\n* Use [BEAT:word] (see BODY LANGUAGE) where the mood of a sentence changes; "
            "never write VFX, MOTION, CUSTOM or ANIMATION tags."
            if beat_mode
            else "\n* Every response MUST include at least one [VFX:...] tag, and "
            "several when the reply has distinct emotional beats. Choose VFX "
            "ids ONLY from the available-effect list above."
        )
        + ("" if beat_mode else _body_language_rules(motion_config, custom_catalog))
        + "\n* Keep responses tight - a few short beats, not a monologue - but "
        "follow the character's own instructions on rhythm and length."
    )


class PromptBuilderMixin:
    """
    Builds the system prompt and API messages.

    Only usable as a mixin of AISystem.
    """

    def _beat_config(self):
        """BeatConfig when the BEAT mode is on (character_files/modules/beats.yaml), else None."""
        try:
            cfg = load_beat_config(self.configs.project_root)
            return cfg if cfg.enabled else None
        except Exception:  # beat mode is optional
            logger.warning("[beats] Config unavailable, using classic tags", exc_info=True)
            return None

    @staticmethod
    def _clean_history_assistant_text(content: str) -> str:
        """
        Removes control tags from assistant history.

        The central HistoryMixin function is usually available as well. This
        local fallback ensures that PromptBuilder does not depend on a
        particular MRO order.
        """
        if not content:
            return ""

        try:
            # PromptBuilderMixin normally expects the
            # HistoryMixin method to be available via self.
            return PromptBuilderMixin._strip_control_tags(content)
        except Exception:  # tag stripping must never abort prompt building
            logger.warning("[prompt] _strip_control_tags failed, using raw content.", exc_info=True)
            return content

    @staticmethod
    def _strip_control_tags(content: str) -> str:
        """
        Removes known runtime tags from old history content.
        """
        # Also remove Drama-3 direction cues and word tags, otherwise the
        # model learns from the history to write them into every sentence.
        from ..shared.output_tags import strip_tags

        return strip_tags(str(content))

    def _get_current_session_history(
        self,
        history: list[dict[str, str]],
    ) -> list[dict[str, str]]:
        """
        Uses HistoryMixin._current_session_history() if available.

        Fallback for tests or alternative MROs.
        """
        current_session_method = getattr(
            self,
            "_current_session_history",
            None,
        )

        if callable(current_session_method):
            return current_session_method(history)

        session_started_at = getattr(
            self,
            "_session_started_at",
            "",
        )

        if not session_started_at:
            return history

        return [msg for msg in history if msg.get("timestamp", "") >= session_started_at]

    def _sanitize_api_history(
        self,
        messages: list[dict[str, str]],
    ) -> list[dict[str, str]]:
        """
        Prepares history for the LLM.

        Assistant control tags are deliberately removed. This way the model
        still gets the conversation content, but not its own old
        control tags as a template to copy.
        """
        sanitized: list[dict[str, str]] = []

        for msg in messages:
            role = msg.get("role")

            if role not in ("user", "assistant"):
                continue

            content = str(msg.get("content", ""))

            if role == "assistant":
                content = self._strip_control_tags(content)

            sanitized.append(
                {
                    "role": role,
                    "content": content,
                }
            )

        return sanitized

    def _build_api_messages(
        self,
        user_input: str,
        history: list[dict[str, str]],
    ) -> list[dict[str, str]]:
        """
        Builds the final API messages.

        Only the current session is passed as normal conversation history.
        Old sessions are no longer fed in as chat history.
        """

        # ---------------------------------------------------------------
        # Determine the current session cleanly.
        #
        # Before:
        #     session_history = history
        #
        # This caused old sessions to still be given to the model
        # despite the existing _current_session_history() method.
        # ---------------------------------------------------------------
        session_history = self._get_current_session_history(history)

        # Explicitly detect an old session.
        is_new_session = len(session_history) == 0 and len(history) > 0

        system_prompt = self.get_enhanced_system_prompt(user_input)

        if is_new_session:
            system_prompt += _NEW_SESSION_NOTICE
        elif session_history and "[earlier session]" in system_prompt:
            system_prompt += _ONGOING_SESSION_NOTICE

        # Very last line before the user message: short VFX mandatory
        # reminder (see build_vfx_tail_reminder()). The strong position
        # directly before generation works more reliably on small models
        # than the VFX block in the middle of the prompt.
        # Text from the server that changes per turn (mood).
        extra = getattr(self, "prompt_extra", None)
        if callable(extra):
            system_prompt += extra()

        beat_cfg = self._beat_config()
        if beat_cfg is not None:
            # BEAT mode: no 200-line VFX list, just the short beat reminder.
            system_prompt += build_beat_tail_reminder(beat_cfg)
        else:
            system_prompt += build_vfx_tail_reminder(self.get_vfx_catalog())

        opt_cfg = self.configs.system_config.get(
            "optimization",
            {},
        )

        history_limit = opt_cfg.get(
            "history_limit",
            10,
        )

        try:
            history_limit = max(
                0,
                int(history_limit),
            )
        except (TypeError, ValueError):
            history_limit = 10

        msgs = [
            {
                "role": "system",
                "content": system_prompt,
            }
        ]

        # ---------------------------------------------------------------
        # Conversation history:
        #
        # Assistant tags are removed once more here.
        # ---------------------------------------------------------------
        if session_history:
            trimmed = session_history[-history_limit:] if history_limit > 0 else session_history

            sanitized_history = self._sanitize_api_history(trimmed)

            msgs.extend(sanitized_history)

        # Current user message always last.
        msgs.append(
            {
                "role": "user",
                "content": user_input,
            }
        )

        return msgs

    def get_enhanced_system_prompt(
        self,
        user_input: str,
    ) -> str:
        """
        Builds the complete system prompt including memory context.

        Historical note: there used to be a second branch here for the
        case memory_session is None, which instead used self.pipeline
        (the old SQL/RAG/lorebook/algorithm system). self.pipeline
        is no longer set anywhere in the current system (always None, see
        core/system.py) and memory_session is ALWAYS set in _init_system()
        before is_initialized=True becomes true - the branch had been
        unreachable code since the rework to MemorySession (it would have
        crashed immediately with AttributeError had it ever fired) and was removed.
        """
        base = (
            self.configs.char_config.get("presets", {})
            .get("default", {})
            .get("system_prompt", "You are Nova.")
        )
        # Prominent VFX mandatory rule directly after the character prompt (i.e.
        # right at the start) - see build_vfx_rule_prompt(): small models
        # follow start rules reliably, but not the VFX block at the end of
        # OUTPUT FORMAT.
        beat_cfg = self._beat_config()
        if beat_cfg is None:
            base += build_vfx_rule_prompt(self.get_vfx_catalog())
        base += _CONTEXT_RELEVANCE_INSTRUCTION
        get_motion_config = getattr(self, "get_motion_config", None)
        get_custom_catalog = getattr(self, "get_custom_catalog", None)
        if beat_cfg is not None:
            # BEAT mode: EMOTION/EXPRESSION format only + the tiny beat vocabulary.
            base += _build_output_format([], None, None, None, beat_mode=True)
            base += build_beat_prompt(beat_cfg)
        else:
            base += _build_output_format(
                self._animation_names,
                self.get_vfx_catalog(),
                get_motion_config() if callable(get_motion_config) else None,
                get_custom_catalog() if callable(get_custom_catalog) else None,
            )

        memory_session = getattr(self, "memory_session", None)
        if memory_session is not None:
            context, _ = memory_session.retrieve_context(user_input)
            if context:
                base += "\n\n" + context

        self._update_debug_state(
            last_base_prompt=base,
            last_prompt=base,
        )
        return base
