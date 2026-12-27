"""Latency bookkeeping, interrupt, mood and the rules for speaking unprompted."""

import asyncio
from datetime import date, datetime
from types import SimpleNamespace

import pytest

from chat_server import core, streaming
from chat_server.bond import Relationship
from chat_server.mood import Mood
from chat_server.pipeline import companion, pipeline_runner, processing
from chat_server.proactive import ProactiveSpeaker
from chat_server.turn import TurnContext
from chat_server.utils import parse_llm_output
from process.llm_funcs.core.history import HistoryMixin
from process.llm_funcs.core.streaming_chat_loop import StreamingChatLoopMixin
from process.llm_funcs.memory.session import MemorySession
from process.llm_funcs.shared.output_tags import normalize_tags
from process.tts_func.tts_preprocess import prepare_tts_texts


class Clock:
    def __init__(self):
        self.now = 1000.0

    def __call__(self):
        return self.now


# ---------------------------------------------------------------- latency
def test_latency_numbers():
    clock = Clock()
    turn = TurnContext("abcdef123", clock=clock)
    clock.now += 0.5
    turn.mark_text()
    turn.tts_times += [1.0, 2.0]
    clock.now += 1.0
    turn.mark_audio()
    clock.now += 3.0
    turn.mark_audio()  # only the first one counts
    data = turn.latency()
    assert (data["first_text_s"], data["first_audio_s"], data["tts_avg_s"], data["total_s"]) == (
        0.5,
        1.5,
        1.5,
        4.5,
    )
    assert "first audio 1.50s" in turn.summary()


# ---------------------------------------------------------------- interrupt
class FakeAI(StreamingChatLoopMixin):
    is_initialized = True

    def __init__(self, tokens):
        self.persisted = []
        self.closed = False
        self.pulled = 0

        def stream(_messages):
            try:
                for token in tokens:
                    self.pulled += 1
                    yield token
            finally:
                self.closed = True

        self.ai_client = SimpleNamespace(get_streaming_response=stream, last_request=None)

    def load_conversation_history(self):
        return []

    def _build_api_messages(self, user_input, history):
        return []

    def _update_debug_state(self, **kwargs):
        pass

    def _persist_turn(self, user_input, text, history, store_memory=True, internal=False):
        self.persisted.append((user_input, text, internal))


TOKENS = [
    "This is the first sentence of a long answer. ",
    "Here comes the second sentence of it. ",
    "And a third sentence follows right after. ",
    "Finally the fourth sentence ends it.",
]


def _play(monkeypatch, tmp_path, ai, turn, on_talk):
    sent = []
    monkeypatch.setattr(streaming, "generate_tts_audio", lambda text, path, **kw: path.write_bytes(b"RIFF"))
    monkeypatch.setattr(streaming, "compute_wav_duration_s", lambda path: 30.0)

    def talk(path, expression, text, duration, **kw):
        sent.append((text, kw))
        on_talk()

    monkeypatch.setattr(streaming, "vrm_talk", talk)
    streaming.run_streaming_turn(
        ai,
        "hi",
        tts_config=None,
        vrm_server_url="http://x",
        default_expression="neutral",
        audio_public_dir=tmp_path,
        turn=turn,
    )
    return sent


def test_interrupt_stops_reply_and_stores_only_what_was_heard(monkeypatch, tmp_path):
    ai = FakeAI(TOKENS)
    turn = TurnContext("t1")
    sent = _play(monkeypatch, tmp_path, ai, turn, on_talk=turn.cancel.set)  # interrupt during sentence 1
    assert len(sent) == 1
    assert ai.persisted == [("hi", f"{sent[0][0]} (interrupted)", False)]
    assert ai.closed and ai.pulled < len(TOKENS)
    assert turn.latency()["interrupted"]  # returned without sitting out the 30 s of audio


def test_cancelled_before_start_plays_nothing(monkeypatch, tmp_path):
    ai = FakeAI(TOKENS)
    turn = TurnContext("t2")
    turn.cancel.set()
    assert _play(monkeypatch, tmp_path, ai, turn, on_talk=lambda: None) == []
    assert ai.persisted == [("hi", "(interrupted before answering)", False)]


def test_new_message_cancels_running_turn(monkeypatch):
    stopped = []
    monkeypatch.setattr(pipeline_runner, "vrm_stop", stopped.append)
    runner = core.PipelineRunner()
    runner.config = SimpleNamespace(vrm_server_url="http://vrm")
    running = runner.current_turn = TurnContext("old")
    assert runner.enqueue(text="wait!", source="ws_client", msg_id="new")
    assert running.cancelled
    runner.executor.shutdown()


# ---------------------------------------------------------------- mood
def test_mood_moves_decays_and_persists(tmp_path):
    clock = Clock()
    mood = Mood(tmp_path / "mood.json", baseline_valence=0.0, half_life_minutes=10, step=0.5, clock=clock)
    mood.apply_emotion("angry", 1.0)
    mood.apply_emotion("angry", 1.0)
    assert mood.current()[0] < -0.6 and mood.label() == "irritated"
    assert mood.energy_level() == "high" and mood.idle_expression() == "sad"
    assert "irritated" in mood.prompt_line()

    assert Mood(tmp_path / "mood.json", clock=clock).current()[0] == pytest.approx(mood.current()[0])
    clock.now += 600  # one half-life
    assert mood.current()[0] == pytest.approx(-0.3375)
    clock.now += 36000
    assert mood.label() == "balanced" and mood.prompt_line() == ""


def test_mood_ignores_unknown_emotion_and_broken_file(tmp_path):
    (tmp_path / "mood.json").write_text("not json", encoding="utf-8")
    mood = Mood(tmp_path / "mood.json", baseline_valence=0.1)
    mood.apply_emotion("majestic", 1.0)
    assert mood.current()[0] == pytest.approx(0.1)


# ---------------------------------------------------------------- speaking unprompted
def _speaker(clock, **overrides):
    return ProactiveSpeaker(
        {"enabled": True, "min_idle_minutes": 10, "max_idle_minutes": 10, "max_per_day": 2, **overrides},
        clock=clock,
    )


def test_proactive_rules():
    clock = Clock()
    speaker = _speaker(clock)
    noon = datetime(2026, 12, 25, 12, 0)
    assert not speaker.due(noon, busy=False)  # not quiet long enough
    clock.now += 600
    assert not speaker.due(noon, busy=True)
    assert speaker.due(noon, busy=False)
    assert not speaker.due(noon.replace(hour=23, minute=30), busy=False)  # quiet hours over midnight
    assert not speaker.due(noon.replace(hour=7, minute=59), busy=False)
    speaker.mark_spoken()
    clock.now += 6000
    assert not speaker.due(noon, busy=False)  # waits for an answer
    speaker.user_active()
    clock.now += 600
    assert speaker.due(noon, busy=False)
    speaker.mark_spoken()
    speaker.user_active()
    clock.now += 600
    assert not speaker.due(noon, busy=False)  # daily limit
    assert speaker.due(noon.replace(day=26), busy=False)


def test_proactive_is_off_without_settings():
    assert not ProactiveSpeaker().due(datetime(2026, 1, 1, 12), busy=False)


def test_queued_instruction_is_marked_internal():
    async def run():
        clock = Clock()
        runner = core.PipelineRunner()
        runner.ai_system = object()
        runner.proactive = _speaker(clock)
        clock.now += 600
        assert runner.queue_proactive(datetime(2026, 12, 25, 12))
        job = runner.input_queue.get_nowait()
        runner.executor.shutdown()
        return job

    job = asyncio.run(run())
    assert job["internal"] and job["source"] == "proactive"


def test_own_message_is_stored_without_user_turn(tmp_path):
    session = MemorySession(tmp_path / "m.db", ai_client=None)
    session.record_assistant("Hey, how was your day?")
    assert [m["role"] for m in session.history_snapshot()] == ["assistant"]


# ---------------------------------------------------------------- whole pipeline
@pytest.mark.parametrize("streaming_enabled", [False, True])
def test_pipeline_reports_latency_and_updates_mood(monkeypatch, tmp_path, streaming_enabled):
    reply = "[EMOTION:happy 1.0] I am really glad that you wrote to me today."
    talks, events = [], []
    for module in (pipeline_runner, streaming):
        monkeypatch.setattr(module, "generate_tts_audio", lambda text, path, **kw: path.write_bytes(b"RIFF"))
        monkeypatch.setattr(module, "compute_wav_duration_s", lambda path: 0.01)
        monkeypatch.setattr(module, "vrm_talk", lambda *a, **kw: talks.append(kw))
    monkeypatch.setattr(processing, "vrm_set_state", lambda *a: None)
    monkeypatch.setattr(pipeline_runner, "vrm_stop", lambda *a: None)
    monkeypatch.setattr(pipeline_runner, "AUDIO_PUBLIC_DIR", tmp_path)
    monkeypatch.setattr(companion, "PROJECT_ROOT", tmp_path)
    monkeypatch.setattr(processing, "prune_audio", lambda: None)

    ai = SimpleNamespace(
        _animation_names=[],
        get_embedder=lambda: None,
        last_request=None,
        chat=lambda text: reply,
        chat_streaming=lambda text, on_chunk, **kw: on_chunk(reply) or reply,
    )
    settings = {"streaming_enabled": streaming_enabled, "mood": {"step": 1.0}}

    async def run():
        runner = core.PipelineRunner()
        runner.ai_system = ai
        runner.tts_config = object()
        runner.config = core.load_config().__class__(settings, "Nova")
        core._setup_companion(runner)

        async def broadcast(event):
            events.append(event)

        runner.manager.broadcast = broadcast
        runner.enqueue(text="hello", source="ws_client", msg_id="abc123")
        worker = asyncio.create_task(runner._process_queue())
        await asyncio.wait_for(runner.input_queue.join(), 10)
        worker.cancel()
        runner.executor.shutdown()
        return runner

    runner = asyncio.run(run())
    assert len(talks) == 1
    assert events[-1]["event"] == "done" and events[-1]["latency"]["first_audio_s"] is not None
    assert runner.mood.label() in ("content", "excited")
    assert runner.current_turn is None and runner.last_latency["interrupted"] is False


def test_vrm_server_stop_endpoint(monkeypatch):
    import vrm_server
    from fastapi.testclient import TestClient

    sent = []

    async def broadcast(payload):
        sent.append(payload)
        return 1

    monkeypatch.setattr(vrm_server.manager, "broadcast", broadcast)
    assert TestClient(vrm_server.app).post("/stop").json() == {"status": "sent", "recipients": 1}
    assert sent == [{"type": "stop"}]


# ---------------------------------------------------------------- relationship
def _bond(tmp_path, day, **cfg):
    return Relationship(tmp_path / "bond.json", cfg, today=lambda: day[0])


def test_points_are_capped_per_day_and_survive_absence(tmp_path):
    day = [date(2026, 12, 1)]
    bond = _bond(tmp_path, day)
    for _ in range(50):
        bond.apply(2)
    assert bond.points == 8 and bond.level == 1
    reached = []
    for offset in range(1, 4):
        day[0] = date(2026, 12, 1 + offset)
        reached += [bond.apply(2) for _ in range(10)]
    assert bond.level == 2 and [r for r in reached if r] == [2]  # announced exactly once
    day[0] = date(2027, 6, 1)
    assert _bond(tmp_path, day).points == 32  # months away cost nothing
    for _ in range(20):
        bond.apply(-2)
    assert bond.points == 26 and bond.level == 1


def test_bad_mood_gives_fewer_points_and_tag_is_read(tmp_path):
    bond = _bond(tmp_path, [date(2026, 12, 1)])
    bond.apply_reply("[BOND:+2] Aww, thank you.", mood_valence=-0.8)
    assert bond.points == 1
    bond.apply_reply("No tag here.")
    bond.apply_reply("[BOND:+9] nonsense")
    assert bond.points == 1


def test_bond_tag_is_never_spoken_or_stored():
    reply = "[BOND:+1] [EMOTION:happy 0.8] It is so good to see you again today."
    parsed = parse_llm_output(reply)
    spoken, tts = prepare_tts_texts(parsed.speak_text, parsed.tts_text)
    assert "BOND" not in spoken and "BOND" not in tts
    assert "BOND" not in HistoryMixin._extract_clean_text(reply)
    assert "BOND:+1" in normalize_tags(reply)  # but it survives until it is rated


def test_levels_change_prompt_unlocks_and_proactive(tmp_path):
    bond = _bond(tmp_path, [date(2026, 12, 1)], style="romantic")
    assert "reserved" in bond.prompt_line() and "crush" not in bond.prompt_line()
    assert not bond.allows_proactive() and "heart-burst" in bond.locked()
    bond.set_level(4)
    assert "crush" in bond.prompt_line() and bond.allows_proactive() and not bond.locked()
    friend = _bond(tmp_path, [date(2026, 12, 1)], style="friend")
    assert friend.level == 4 and "crush" not in friend.prompt_line()


def test_level_raises_mood_baseline(tmp_path):
    runner = core.PipelineRunner()
    runner.mood = Mood(baseline_valence=0.2, step=0.15)
    runner.mood_base = (0.2, 0.15)
    runner.bond = _bond(tmp_path, [date(2026, 12, 1)])
    runner.bond.set_level(5)
    core._apply_bond(runner)
    runner.executor.shutdown()
    assert runner.mood.baseline_valence == pytest.approx(0.52)
    assert runner.mood.step == pytest.approx(0.24)


def test_bond_endpoints_and_celebration(monkeypatch, tmp_path):
    import vrm_server
    from fastapi.testclient import TestClient

    monkeypatch.setattr(core.runner, "bond", _bond(tmp_path, [date(2026, 12, 1)]))
    client = TestClient(core.app)
    assert client.post("/bond", json={"level": 3}).json()["name"] == "Friendly"
    assert client.get("/bond").json()["points"] == 80
    assert client.post("/bond", json={"level": 9}).status_code == 422

    sent, celebrated = [], []

    async def broadcast(payload):
        sent.append(payload)
        return 1

    monkeypatch.setattr(vrm_server.manager, "broadcast", broadcast)
    assert (
        TestClient(vrm_server.app).post("/bond_up", json={"level": 2, "name": "Acquaintance"}).status_code
        == 200
    )
    assert sent == [{"type": "bond_up", "level": 2, "name": "Acquaintance"}]

    # A reply that crosses a threshold announces the new level.
    monkeypatch.setattr(companion, "vrm_bond_up", lambda url, level, name: celebrated.append(level))
    runner = core.PipelineRunner()
    runner.config = SimpleNamespace(vrm_server_url="http://vrm")
    runner.bond = _bond(tmp_path, [date(2026, 12, 2)])
    runner.bond.points = 29
    asyncio.run(core._update_companion(runner, "[BOND:+1] Nice!", internal=True))
    assert celebrated == []  # her own messages are not rated
    asyncio.run(core._update_companion(runner, "[BOND:+1] Nice!", internal=False))
    runner.executor.shutdown()
    assert celebrated == [2]
