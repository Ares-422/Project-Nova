import argparse
import json
import sys
from pathlib import Path

import requests

# Standalone script (no main_chat.py bootstrap ahead of it) - the project root
# must be added to sys.path here itself so config_hub is importable (see the
# same pattern in vrm_server.py).
if __name__ == "__main__":
    _project_root = Path(__file__).resolve().parent.parent
    if str(_project_root) not in sys.path:
        sys.path.insert(0, str(_project_root))

from config_hub.config_hub import HUB
from config_hub.security import auth_headers

_DEFAULT_CHAT_SERVER_URL = HUB.get_service_url("main_chat", default="http://127.0.0.1:9000")


def send_message(base_url: str, text: str, source: str = "text_client") -> dict:
    url = f"{base_url.rstrip('/')}/message"
    payload = {
        "text": text,
        "source": source,
    }
    resp = requests.post(url, json=payload, headers=auth_headers(), timeout=30)
    resp.raise_for_status()
    return resp.json()


def get_status(base_url: str) -> dict:
    url = f"{base_url.rstrip('/')}/status"
    resp = requests.get(url, timeout=10)
    resp.raise_for_status()
    return resp.json()


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Simple text client for the Project Nova main chat server.")
    parser.add_argument(
        "--url",
        default=_DEFAULT_CHAT_SERVER_URL,
        help=f"Base URL of the chat server (default: {_DEFAULT_CHAT_SERVER_URL})",
    )
    parser.add_argument(
        "--status",
        action="store_true",
        help="Query the server status instead of sending a message.",
    )
    parser.add_argument(
        "--interactive",
        action="store_true",
        help="Start the interactive terminal mode.",
    )
    parser.add_argument(
        "text",
        nargs="*",
        help="Text of the message to send to the chat server.",
    )
    return parser.parse_args()


def run_interactive(base_url: str) -> int:
    print("Project Nova text client. Type /status for server status, /exit to quit.")
    while True:
        try:
            text = input("> ").strip()
        except (EOFError, KeyboardInterrupt):
            print("\nExiting text client.")
            return 0

        if not text:
            continue
        if text.lower() in ("/exit", "/quit", "exit", "quit"):
            print("Exiting text client.")
            return 0
        if text.lower() == "/status":
            try:
                status = get_status(base_url)
                print(json.dumps(status, indent=2, ensure_ascii=False))
            except requests.exceptions.RequestException as exc:
                print(f"Connection error: {exc}")
            continue

        try:
            result = send_message(base_url, text)
            print(json.dumps(result, indent=2, ensure_ascii=False))
        except requests.exceptions.HTTPError as exc:
            print(f"HTTP error: {exc}")
            try:
                print(exc.response.json())
            except ValueError:
                print(exc.response.text)
        except requests.exceptions.RequestException as exc:
            print(f"Connection error: {exc}")


def main() -> int:
    args = parse_args()
    base_url = args.url

    try:
        if args.status:
            status = get_status(base_url)
            print(json.dumps(status, indent=2, ensure_ascii=False))
            return 0

        if args.interactive or not args.text:
            return run_interactive(base_url)

        message = " ".join(args.text).strip()
        if not message:
            print("Error: empty message text.")
            return 1

        result = send_message(base_url, message)
        print("Message sent:")
        print(json.dumps(result, indent=2, ensure_ascii=False))
        return 0
    except requests.exceptions.HTTPError as exc:
        print(f"HTTP error: {exc}")
        try:
            print(exc.response.json())
        except ValueError:
            print(exc.response.text)
        return 1
    except requests.exceptions.RequestException as exc:
        print(f"Connection error: {exc}")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
