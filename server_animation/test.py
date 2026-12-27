"""Manual smoke-test script for the animation server (manifest host).

Since the manifest refactor the server no longer broadcasts anything to
clients - it only serves catalogs/manifests via REST. This script checks
exactly that: fetch the list, reload each manifest individually, verify the
schema against the expected keys.
"""

import requests

BASE_URL = "http://localhost:8002"
REQUIRED_KEYS = {
    "name",
    "version",
    "description",
    "AnimationPath",
    "tags",
    "FacialExpressions",
    "VokalExpressions",
}


def get_animation_names() -> list[str]:
    try:
        r = requests.get(f"{BASE_URL}/animations/list", timeout=5)
        r.raise_for_status()
        animations = r.json().get("animations", [])
        return [item["name"] for item in animations if isinstance(item, dict) and "name" in item]
    except (requests.RequestException, ValueError, AttributeError) as e:
        print(f"Error fetching animation list: {e}")
        return []


def fetch_manifest(name: str) -> dict | None:
    try:
        r = requests.get(f"{BASE_URL}/api/manifest/{name}", timeout=5)
        if r.status_code == 200:
            return r.json()
        print(f"  ✗ {name}: HTTP {r.status_code}")
        return None
    except (requests.RequestException, ValueError) as e:
        print(f"  ✗ {name}: connection error ({e})")
        return None


def main():
    print("=== Animation server smoke test ===\n")
    names = get_animation_names()
    if not names:
        print("No animations found. Is the server running on port 8002?")
        return

    idle_names = [n for n in names if n.startswith("idle_")]
    selectable_names = [n for n in names if not n.startswith("idle_")]
    print(
        f"Found: {len(names)} manifests "
        f"({len(idle_names)} idle_ pool, {len(selectable_names)} LLM-selectable).\n"
    )

    ok, failed = 0, 0
    for name in names:
        manifest = fetch_manifest(name)
        if manifest is None:
            failed += 1
            continue
        missing = REQUIRED_KEYS - set(manifest.keys())
        if missing:
            print(f"  ✗ {name}: missing fields {missing}")
            failed += 1
            continue
        print(f"  ✓ {name} -> {manifest['AnimationPath']}")
        ok += 1

    print(f"\n=== Result: {ok} OK, {failed} failed ===")

    # Negative test: unknown name must return 404
    r = requests.get(f"{BASE_URL}/api/manifest/does_not_exist", timeout=5)
    print(
        f"Negative test (unknown name): HTTP {r.status_code} "
        f"({'OK' if r.status_code == 404 else 'UNEXPECTED'})"
    )


if __name__ == "__main__":
    main()
