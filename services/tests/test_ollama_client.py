import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

from llm_funcs.ai.client import AIClient  # noqa: E402
from llm_funcs.core.chat_loop import _extract_response_content

SEEN: list[tuple[str, dict]] = []


class _Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        SEEN.append((self.path, body))
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        if self.path == "/api/chat" and body.get("stream"):
            for tok in ("Hel", "lo"):
                self.wfile.write((json.dumps({"message": {"content": tok}, "done": False}) + "\n").encode())
            self.wfile.write((json.dumps({"message": {"content": ""}, "done": True}) + "\n").encode())
        elif self.path == "/api/chat":
            self.wfile.write(
                json.dumps({"message": {"role": "assistant", "content": "Hello"}, "done": True}).encode()
            )
        else:
            self.wfile.write(json.dumps({"done": True}).encode())


def _client(monkeypatch):
    for var in ("HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"):
        monkeypatch.delenv(var, raising=False)
    monkeypatch.setenv("NO_PROXY", "127.0.0.1")
    srv = HTTPServer(("127.0.0.1", 0), _Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    cfg = {
        "provider": "ollama",
        "model": "nova-v4:latest​ ",
        "endpoint": f"http://127.0.0.1:{srv.server_port}",
        "max_tokens": 50,
        "num_ctx": 1024,
    }
    return AIClient(config=cfg), srv


def test_history_sent_as_real_turns(monkeypatch):
    SEEN.clear()
    client, srv = _client(monkeypatch)
    try:
        msgs = [
            {"role": "system", "content": "SYS"},
            {"role": "user", "content": "Hello"},
            {"role": "assistant", "content": "Hi Coco"},
            {"role": "user", "content": "How are you?"},
        ]
        resp = client.get_response(msgs)
        assert resp.choices[0].message.content == "Hello"
        path, body = SEEN[-1]
        assert path == "/api/chat" and "prompt" not in body
        assert [m["role"] for m in body["messages"]] == ["system", "user", "assistant", "user"]
        assert body["model"] == "nova-v4:latest"  # invisible chars / spaces removed
        assert "\n\n" in body["options"]["stop"]
        assert "".join(client.get_streaming_response(msgs)) == "Hello"
        assert SEEN[-1][0] == "/api/chat" and SEEN[-1][1]["stream"] is True
        client.get_response(msgs, stop=["\nUser:"], model="other")
        assert SEEN[-1][1]["options"]["stop"] == ["\nUser:"] and SEEN[-1][1]["model"] == "other"
    finally:
        srv.shutdown()


def test_github_string_response_is_normalized():
    normalized = AIClient._normalize_chat_response("Hello")
    assert normalized.choices[0].message.content == "Hello"
    assert _extract_response_content("Hello") == "Hello"


def test_github_dict_response_is_normalized():
    normalized = AIClient._normalize_chat_response({"choices": [{"message": {"content": "Hello from dict"}}]})
    assert normalized.choices[0].message.content == "Hello from dict"
    assert (
        _extract_response_content({"choices": [{"message": {"content": "Hello from dict"}}]})
        == "Hello from dict"
    )


def test_session_notices(tmp_path):
    from llm_funcs.core.prompt_builder import PromptBuilderMixin

    class Fake(PromptBuilderMixin):
        configs = type("C", (), {"system_config": {}, "char_config": {}})()
        _animation_names: list = []
        _history: list = []
        prompt = "BASE [earlier session] x"

        def get_enhanced_system_prompt(self, user_input):
            return self.prompt

        def get_vfx_catalog(self):  # provided by AISystem in production
            return {}

        def _current_session_history(self, history):
            return self._history

    f = Fake()
    old = [{"role": "user", "content": "a"}, {"role": "assistant", "content": "b"}]
    new_sys = f._build_api_messages("hi", old)[0]["content"]
    assert "NEW conversation session" in new_sys and "ALREADY IN PROGRESS" not in new_sys
    f._history = old
    cont_sys = f._build_api_messages("hi", old)[0]["content"]
    assert "ALREADY IN PROGRESS" in cont_sys and "NEW conversation session" not in cont_sys
