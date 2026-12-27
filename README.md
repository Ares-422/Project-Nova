# Project Nova

Project Nova is a local, Windows-first AI companion / VTuber platform. A speech or text input is turned into a
reply by a local LLM (Ollama, default model `nova-v4:latest`), spoken by a local TTS (Chatterbox Turbo) and
performed by a 3D VRM avatar in the browser (or a transparent Electron overlay for OBS) with lip sync, facial
expressions, body animations, motion blocks, custom animation timelines and three visual-effect systems.
Persistent memory, a lorebook and a character persona make the reply consistent over time.

```text
 microphone / text box
        │
        ▼
 ASR (faster-whisper) ──► Main chat server :9000 ──► LLM (Ollama :11434 or GitHub Models)
                              │   memory + lorebook + persona in the prompt
                              │   parses [TAGS] ──► script events (expression, vfx, motion, custom, pose, ...)
                              ▼
                        TTS server :8004 (Chatterbox Turbo)  ──► audio + duration
                              │
                              ▼
                        VRM server :8000  ── WebSocket ──►  browser client :8080  /  Electron overlay
                                                         (audio, subtitles, lip sync, timeline playback)
                        Animation server :8002  ◄── poses, clips, sequences, manifests (editor + catalog)
```

Everything runs on your machine. After the one-time installation the client needs no internet (no CDN, no web
fonts). External providers (GitHub Models) are optional and only used when configured.

---

## Table of contents

1. [Features](#1-features)
2. [Repository layout](#2-repository-layout)
3. [Requirements](#3-requirements)
4. [Installation](#4-installation)
5. [Starting Nova](#5-starting-nova)
6. [Ports and services](#6-ports-and-services)
7. [Configuration reference](#7-configuration-reference)
8. [The reply format: tags](#8-the-reply-format-tags)
9. [Beat mode (director layer)](#9-beat-mode-director-layer)
10. [Animation system: poses, clips, sequences, motion blocks, VFX](#10-animation-system)
11. [Memory system](#11-memory-system)
12. [HTTP and WebSocket API](#12-http-and-websocket-api)
13. [Web client and overlay](#13-web-client-and-overlay)
14. [Hidden and advanced features](#14-hidden-and-advanced-features)
15. [Security](#15-security)
16. [Tests](#16-tests)
17. [Developer tools and maintenance](#17-developer-tools-and-maintenance)
18. [Troubleshooting](#18-troubleshooting)
19. [Known limitations](#19-known-limitations)

---

## 1. Features

* **Full voice and text pipeline**: text box, push-to-talk or continuous ASR, LLM chat, TTS, lip sync, subtitles.
* **VRM rendering** with three.js and `@pixiv/three-vrm`: expressions, spring-bone physics, idle life, breathing,
  bokeh, wind, toon shading, Iris Jelly eyes.
* **Timed performance**: the LLM reply is parsed into a script (expressions, animations, scene/particle/avatar VFX,
  motion blocks, custom clips and sequences, poses, TTS direction cues) that is played in sync with the audio.
* **Three VFX systems** (scene, particle, avatar) with 53 / 45 / 109 effects in this checkout.
* **Custom animation timelines**: create clips and sequences in the browser (Animations tab); the LLM can trigger them.
* **Beat mode (proof of concept)**: the 8B model only writes one of 12 mood words per sentence; a server-side
  "director" chooses poses, clips, motion blocks and effects (see section 9).
* **Persistent memory**: SQLite notes with key-based updates, core card, session notepad, episode summaries,
  optional semantic retrieval, and "remember that ..." / "forget ..." chat commands.
* **Character and lore**: persona presets and a lorebook in YAML/JSON.
* **Security basics**: loopback binding, optional API key for all control endpoints, CORS allow-list.
* **Developer tooling**: interactive CPMI shell, terminal chat clients, offline checks, pytest and `node:test`
  suites, beat simulator, project mapping/backup scripts, LoRA training helpers.

## 2. Repository layout

| Path | Purpose |
|---|---|
| `server/main_chat.py` | Entry point of the main chat server (port 9000) |
| `server/chat_server/` | FastAPI app (`core.py`), message pipeline (`pipeline/`), streaming, tag parsing (`utils.py`, `models.py`), animation/VFX/custom matching, memory routes, **choreographer** (beat mode) |
| `server/vrm_server.py` | VRM server: `/talk`, `/set_state`, audio + animation broadcast over WebSocket (port 8000) |
| `server/process/llm_funcs/` | Prompt builder, history, Ollama / OpenAI-compatible client, memory package, shared catalogs and tag helpers, CLI chat |
| `server/process/tts_func/` | TTS client, text preprocessing, direction cues, lip-sync cues |
| `server/process/vrm_func/` | VRM ping/helper functions |
| `server/text_client.py` | Minimal terminal client for the chat server |
| `server_animation/` | Animation server (port 8002): manifests, poses, clips, sequences, editor API |
| `server_tts/` | Chatterbox Turbo launcher (port 8004), reference audio, `tts_server.bat` |
| `asr_client/` | Microphone capture and faster-whisper ASR client |
| `client/` | Web client (three.js + three-vrm), `overlay/` (Electron), `vfx/` (VFX catalogs and assets), `tests/` |
| `character_files/` | Everything configurable: character/persona, lorebook, pipeline and module YAML, service registry |
| `config_hub/` | Central YAML loader and security helpers (API key, CORS, bind host) |
| `memory/` | Runtime data: `nova_memory.sqlite3`, `core_card.txt`, `session_notepad.json` |
| `services/CPMI/` | CPMI plugin shell (start servers, status, logs, config editing, clients) |
| `services/tests/` | Python test-suite (pytest) |
| `scripts/` | Windows `.bat`/`.ps1` start, install and maintenance scripts, `beat_simulator.py` |
| `.docs/` | Older notes, `.gitignore` template |
| `conversation_history.json` | Chat history of the current character (plus `.previous.json`) |
| `backup.py` | Source/config archive helper |
| `pyproject.toml` | Dependency groups, pytest and ruff settings |
| `start_servers.bat`, `start_vts.bat`, `cpmi_shell.bat` | Convenience launchers |

Large modules keep their entry file and spread the implementation over a subfolder next to it:

| Entry file | Parts |
|---|---|
| `server/chat_server/core.py` | `server/chat_server/pipeline/` |
| `server/process/llm_funcs/memory/store.py` | `memory/store_parts/` |
| `asr_client/asr_auto_record.py` | `asr_client/recording/` |
| `client/src/systems/DebugSystem.js` | `client/src/systems/debug/` |
| `client/src/core/MotionBlockController.js` | `client/src/core/motionBlocks/` |
| `client/src/core/IdleLife.js` | `client/src/core/idleLife/` |
| `client/src/ui/TimelineEditor.js` | `client/src/ui/timelineEditor/` |
| `client/src/managers/IdleAnimationManager.js` | `client/src/managers/idleAnimation/` |

Python parts are mixin classes or plain modules; JavaScript parts are objects of methods attached with
`client/src/utils/mixin.js`.

Directories that exist on the original machine but are machine-local and not part of source archives:
`.venv/`, `tools/` (portable Node.js, FFmpeg, Chatterbox, VTube Studio), `fine_tune/` (LoRA training, datasets,
checkpoints), `audio/` (generated wavs), `client/node_modules/`, `dev_space/` (VTube Studio bridge, experiments).

## 3. Requirements

* Windows 10/11 (the launchers are `.bat`; the Python code itself is portable).
* Python 3.10 or newer, Node.js 18 or newer (22 is the tested baseline).
* NVIDIA GPU strongly recommended (Ollama, faster-whisper, Chatterbox). CPU works but is slow.
* [Ollama](https://ollama.com) with the model named in `llm_system_config.yaml` (default `nova-v4:latest`).
* A VRM 0.x/1.x model in `client/public/models/`.
* Microphone and speakers for speech mode.
* FFmpeg on `PATH` (helper: `scripts\installation\add_ffmpeg_to_path.ps1`).

## 4. Installation

Run everything from the project root.

### 4.1 Python environment

```bat
py -3.10 -m venv .venv
.venv\Scripts\activate.bat
python -m pip install --upgrade pip
python -m pip install fastapi uvicorn pydantic websockets httpx requests pyyaml python-dotenv coloredlogs numpy soundfile psutil openai
python -m pip install faster-whisper torch sounddevice sentence-transformers faiss-cpu wtpsplit librosa
python -m pip install pytest ruff
```

`pyproject.toml` lists the same dependency groups (`asr`, `memory`, `vts`, `dev`), so `pip install ".[dev]"` works from
the project root.

### 4.2 Node packages (web client and overlay)

```bat
scripts\installation\install_node_modules.bat
```

or manually:

```bat
cd client && npm install && npm run check-offline
cd overlay && npm install
```

Versions are pinned (`three 0.177`, `@pixiv/three-vrm 3.4.x`). `scripts\installation\reinstall_node_modules.bat`
does a clean reinstall; `update_nodejs.bat` and `add_node_to_path.ps1` help with the portable Node.js in `tools\`.

### 4.3 Secrets

```bat
copy server\process\llm_funcs\.env.example server\process\llm_funcs\.env
```

| Variable | Meaning |
|---|---|
| `GITHUB_TOKEN` | Only for the GitHub Models provider |
| `NOVA_API_KEY` | Optional key protecting the control endpoints (section 15) |
| `PYTHONDONTWRITEBYTECODE` | `1` = no `__pycache__` |
| `CHAT_SERVER_HOST/PORT`, `VRM_SERVER_HOST/PORT`, `ANIMATION_SERVER_HOST/PORT` | Override bind address and port |
| `OLLAMA_URL`, `OPENAI_API_KEY`, `CHARACTER_CONFIG_PATH` | Provider/character overrides |
| `MAIN_CHAT_CONFIG_PATH`, `TTS_CONFIG_PATH`, `ASR_CONFIG_PATH`, `VRM_CONFIG_PATH`, `MOTION_TAGS_CONFIG_PATH` | Use another YAML file than the default |
| `NOVA_CLIENT_ANIMATIONS_DIR` | Where the animation server finds the client's bundled animations |

**Never share the project folder or archives that contain `server/process/llm_funcs/.env`,
`dev_space/vts/vts_token.txt` or any `*token*.txt`.** `.docs/.gitignore` already excludes them.

### 4.4 TTS (Chatterbox Turbo)

```bat
scripts\installation\install_chatterbox_tts.bat
```

Creates a portable Python 3.10 environment in `tools\chatterbox`, picks the CUDA or CPU package set, configures
the API on port 8004 and runs a real startup test. The first run downloads the model (allow up to 45 minutes).
PowerShell options: `-InstallType Auto|Cpu`, `-SkipStartupTest`, `-LeaveServerRunning`.
The reference voice must be in `server_tts\reference_audio` (`character_files\character\ref_audio.wav` is used by
default, see `tts_config.yaml`).

### 4.5 LLM, ASR and avatar

* **LLM**: `ollama pull` / `ollama create` the model from `llm_system_config.yaml` (`api.model`). To use GitHub
  Models set `api.provider` accordingly and fill `GITHUB_TOKEN`.
* **ASR**: faster-whisper downloads `base.en` on first use (`asr_config.yaml`).
* **Avatar**: put the `.vrm` file into `client/public/models/` and set `paths.vrm` in
  `client/config/default.config.js`.

### 4.6 Lip sync (optional)

Download [Rhubarb Lip Sync](https://github.com/DanielSWolf/rhubarb-lip-sync/releases) 1.14.0 for Windows and unzip
it so that `tools\Rhubarb-Lip-Sync-1.14.0-Windows\rhubarb.exe` exists. Each reply is then analysed before playback,
and the client shows the timed mouth shapes (`lip_sync_cues` in `/talk` and `start_animation`). Without Rhubarb, or
if it fails or exceeds `lip_sync.timeout_seconds`, the mouth follows the audio signal as before. Switch it off with
`lip_sync: rhubarb: false` in `main_chat.yaml`. Recognition uses the
spoken text for English and a phonetic recogniser for other languages.

---

## 5. Starting Nova

```bat
start_servers.bat
```

opens four windows: main chat (9000), animation server (8002), VRM server (8000) and Chatterbox TTS (8004).
Individual launchers:

```bat
scripts\server\main_chat.bat        :: python server\main_chat.py
scripts\server\server_vrm.bat       :: python server\vrm_server.py
scripts\server\server_animation.bat :: python server_animation\server.py
server_tts\tts_server.bat           :: Chatterbox Turbo
```

Clients (start after the servers, Ollama must be running):

```bat
scripts\clients\web_ui-offline.bat       :: http://localhost:8080 (installs missing npm packages, fully offline)
scripts\clients\web_ui-online.bat        :: same, with npm install when node_modules is missing
scripts\clients\model_overlay.bat        :: Electron overlay
scripts\clients\web_ui-and-overlay.bat   :: both
scripts\clients\client_asr.bat           :: microphone -> chat server
scripts\clients\llm_cli.bat              :: terminal chat directly with the LLM pipeline
cpmi_shell.bat                           :: plugin shell
start_vts.bat                            :: VTube Studio (optional)
```

Never open `client/index.html` through `file://`; ES modules need an HTTP server (`cd client && npm run dev`).

Quick text test without a browser:

```bat
python server\text_client.py "Hello Nova"
python server\text_client.py --status
python server\text_client.py --interactive     :: /status shows the server status, /exit quits
```

## 6. Ports and services

Single source of truth: `character_files/services_config.yaml` (read by Python through `config_hub.HUB` and by the
CPMI status plugin). Other YAML files may override individual values deliberately.

| Service | Default | Notes |
|---|---|---|
| Main chat | `127.0.0.1:9000` | `/message`, `/ws`, `/status`, `/memory/...` |
| VRM server | `127.0.0.1:8000` | `/talk`, `/set_state`, `/ws`, `/ws_status`, `/health` |
| Animation server | `127.0.0.1:8002` | Was 8001 until it collided with VTube Studio's API |
| TTS (Chatterbox Turbo) | `127.0.0.1:8004` | `main_chat.yaml: tts.server_url` |
| Ollama | `127.0.0.1:11434` | Client only, never hosted by Nova |
| AudioCPP (Fish Audio Drama 3) | `127.0.0.1:8081` | Optional OpenAI-compatible TTS |
| Web UI | `8080` static (`http-server`), `5173` Vite | |
| VTube Studio bridge / API | `8010` / `8001` | Informational, separate tool |

To reach Nova from another device set a host to `0.0.0.0`, **set `NOVA_API_KEY`** and add the client origin to
`cors_origins` in `main_chat.yaml`.

## 7. Configuration reference

All paths are relative to the project root. YAML files are read at startup unless noted otherwise. Each file names
its purpose and related files in its header.

### 7.1 `character_files/services_config.yaml`
Hosts and ports of `main_chat`, `vrm_server`, `animation_server`; URLs of `ollama`, `audiocpp`, `github_models`;
ports of `web_ui` (`port`, `static_port`).

### 7.2 `character_files/pipeline/main_chat.yaml`

Settings are grouped under `main_chat:`. Files in the older flat layout (`tts_server_url`, `lip_sync_enabled`, ...)
are still read.

| Section | Keys |
|---|---|
| `tts` | `server_url` (empty = `services_config.yaml`), `language`, `streaming` (`false`: wait for the whole reply, `true`: sentence by sentence) |
| `lip_sync` | `rhubarb` (on/off, section 4.6), `timeout_seconds` |
| `avatar` | `vrm_server_url`, `default_expression`, `fallback_animation` (`null` = off; unused in beat mode) |
| `llm` | `timeout_seconds` (0 = no timeout) |
| `companion` | `interrupt`, `mood`, `relationship`, `proactive` |
| `logging` | `level` |
| `cors_origins` (top level) | Allowed browser origins for the chat and VRM server |

### 7.3 `character_files/pipeline/llm_system_config.yaml`

| Section | Keys |
|---|---|
| `general` | `history_file` |
| `api` | `provider` (`ollama` or GitHub Models), `model`, `endpoint`, `api_key`, `temperature`, `top_p`, `max_tokens` (short replies by design), `num_ctx`, `repeat_penalty`, `repeat_last_n`, `max_retries`, `retry_backoff`, `ollama_timeout`, `ssl_verify`, `ca_bundle`, `skip_connection_test`, `keep_client_on_test_failure` |
| `animation_server` | `url`, `cache_ttl`, `fail_cooldown`, `max_retries` (animation list cache) |
| `optimization` | `history_limit`, `rolling_window_messages`, `rolling_window_evict_messages`, `max_reply_sentences`, `lorebook_file` |
| `memory` | `db_file`, `core_card_file`, `extract_every_turns`, `note_limit`, `retrieval_limit`, `min_score`, `semantic`, `semantic_min_score`, `semantic_model`, `utility_model`, `notepad`, `notepad_file`, `notepad_max_lines`, `episodes`, `prompt_budget_chars` |
| `logging` | `level`, `color` |

### 7.4 `character_files/character/character_config.yaml`
`waifu_name`, `history_file`, `presets.<name>.system_prompt` (persona and hard rules such as "always speak
English", expression rules, stumble/repeat behaviour).
`character_files/character/Lorebook.json` holds lore entries injected on keyword match.

### 7.5 `character_files/modules/`

| File | Purpose |
|---|---|
| `asr_config.yaml` | Connection, `mode`, recording (`samplerate`, `device`, silence and duration limits), transcription (`model_name` default `base.en`, `language`, VAD, beam sizes), streaming chunk settings; device and compute type are automatic |
| `tts_config.yaml` | `api_format: chatterbox`, `model`, `output_gain_db` (+ peak limiter), `ref_audio_path`, `emotion_directions`, languages, retries, `debug_output` |
| `vrm_ping_config.yaml` | VRM server endpoints and timeouts, `audio_dir`, `default_expression`, `ws_heartbeat_timeout`, `client_timeout` |
| `motion_tags.yaml` | Allowed `[MOTION:...]` names with the hint text that goes into the prompt (classic mode) |
| `beats.yaml` | Beat vocabulary and director settings (section 9) |
| `asset_registry.yaml` | Pose / clip / motion / VFX registry used by the director (section 9) |

### 7.6 `client/config/default.config.js`
`endpoints.*`, `paths.vrm`, `paths.background`, `renderer.useBackgroundImage`, `renderer.maxPixelRatio`,
`camera.minAspect`, `camera.maxDistanceFactor`, `subtitle.*` (font, `clamp(...)` size, position),
`debug.logLevel` (`info`/`debug`), `debug.showPanel`, `debug.showReopenButton`, plus lights, lip sync and idle life.
Runtime changes made in the debug panel are stored in the browser's `localStorage`.

### 7.7 Hot reloading
Re-read without a restart: `beats.yaml` and `asset_registry.yaml` (mtime cache), the custom animation catalog
(every 5 s), poses and timeline files (via "Reload files" in the client). Everything else: restart the server.

## 8. The reply format: tags

The LLM answers in plain text with inline tags instead of JSON. Unknown bracket tags are stripped so they never
reach the TTS or the subtitles.

| Tag | Effect |
|---|---|
| `[EMOTION:happy 0.8]` | Emotion of the voice (one per reply) |
| `[EXPRESSION:relaxed 0.6]` | Face expression from that point until the next expression tag |
| `[ANIMATION:free text]` | One body animation, matched semantically against the manifests |
| `[VFX:scene:ID]`, `[VFX:particle:ID]`, `[VFX:avatar:ID]` | Effect from `client/vfx/<system>/catalog.json` |
| `[MOTION:head.tilt.left]` | Toggle a motion block (first tag on, second off; allowed names in `motion_tags.yaml`; switched off when the audio ends) |
| `[CUSTOM:clip:Name]`, `[CUSTOM:sequence:Name]` | Play a custom clip/sequence from the Animations tab (max. 2 per reply; `clip`/`sequence` may be omitted) |
| `[BEAT:word]` | Beat mode only: one mood word, expanded by the server (section 9) |
| `[soft giggle, teasing tone]` | TTS direction cue (Drama 3 style); removed from subtitles and history |
| `<whisper>text</whisper>` | Paired TTS emphasis tag |

Parsing lives in `server/chat_server/utils.py::parse_llm_output`; the results are `ScriptEvent`s
(`chat_server/models.py`) with a position in percent of the spoken text. After the TTS duration is known they become
seconds and are sent to the VRM server (`/talk`) and from there to the client as `start_animation`.

Fallbacks in classic mode: a mood-matching VFX when the LLM wrote none (`pick_fallback_vfx`) and a fallback
animation (`vrm_fallback_animation`). Both are switched off in beat mode.

## 9. Beat mode (director layer)

A small model cannot choose between hundreds of VFX ids and clips. Beat mode makes the LLM an actor and the server
the director. Full documentation: [`README_BEATS.md`](README_BEATS.md). Summary:

* `character_files/modules/beats.yaml` -> `enabled: true|false` (default `true` in this checkout).
* Vocabulary: `shy, embarrassed, teasing, surprised, annoyed, thoughtful, sad, proud, tender, laughing, sighing, excited`.
* The prompt shrinks: the VFX list, `[MOTION]` and `[CUSTOM]` sections are replaced by a ~1 KB beat section.
* `Choreographer.apply()` replaces each `[BEAT]` by a recipe: one body leader (clip/sequence **or** held pose),
  gaze and head motion blocks (switched on and off by the server), at most one VFX, varied, without repeating the
  last picks, scaled by emotion intensity, with cooldowns and restraint on repeats.
* Server-side liveliness: punctuation patterns, density regulator (no long dead stretches, no pile-ups), fallback
  classification (embedder, then emotion) when the LLM forgets the beat.
* New script event `pose` -> `client/src/core/PoseRunner.js`.
* Offline tuning: `python scripts\maintenance\beat_simulator.py` (30 standard sentences + metrics),
  `--validate --real` checks the registry against your real poses, clips and VFX ids.

## 10. Animation system

| Asset | Where | Notes |
|---|---|---|
| Body animations (`.vrma`, `.fbx`) | `client/src/animations/` | Names and metadata in `server_animation/manifests/*.json` |
| Poses | `server_animation/poses/*.json` | `{name, version, description, offsets{bone:{x,y,z}}, absolute{}}`, JSON files, one per pose; edited in Debug -> Poses |
| Custom clips | `server_animation/clips/`, `client/src/animations_custom/clips/` | Timeline JSON; the server copy wins over the bundled one |
| Custom sequences | `.../sequences/` | Ordered clips; sequences whose clips are missing are not offered to the LLM |
| Motion blocks | `client/src/core/MotionBlockController.js` (+ `motionBlocks/`) | `eyes.*` (29) and `head.*` (20) blocks, poses applied through `applyPose()` |
| VFX | `client/vfx/{scene,particle,avatar}/` | `catalog.json` per system; assets next to it |

Add a short **description** to every clip ("Description for the AI" in the editor) so the model, and the beat
registry's keyword matching, know when it fits. Finite clips run to their end; looping clips are faded out when
the audio ends. Text-only replies play `[CUSTOM]` events immediately and skip `[MOTION]` toggles.

## 11. Memory system

Details: `server/process/llm_funcs/memory/README.md`. Four layers, all LLM work in one background thread; the chat
path only reads.

* **Core card** (`memory/core_card.txt`): always-in-prompt facts, updated automatically.
* **Notes** (`nova_memory.sqlite3`, SQLite + FTS5): `fact`, `thread`, `person`, `moment`, with optional
  `subject`+`attr` keys (new info replaces old, old stays as inactive history), `due_at` (open loops),
  `importance` 1-3, `source` (`llm`, `notepad`, `user`, `manual`).
* **Session notepad** (`memory/session_notepad.json`): small model updates notes after every substantial user message;
  promoted to long-term notes and a one-paragraph **episode** summary on shutdown.
* **Rolling window** with a gist of the older part of the session.
* Prompt budget `memory.prompt_budget_chars` (default 1400 characters).
* Rules enforced in code: notes come only from user messages and must be ≥ 60 % grounded in the user's words;
  relative dates ("friday", "in 3 days") are resolved to absolute dates by `dates.py`, not by the model.
* Inspect/edit through the `/memory` API or the memory panel in the web client.

## 12. HTTP and WebSocket API

When `NOVA_API_KEY` is set, endpoints marked 🔒 need the header `X-API-Key: <key>`; WebSockets need `?api_key=<key>`.

**Main chat (:9000)**

| Method | Path | Purpose |
|---|---|---|
| POST 🔒 | `/message` | Send user text (`{"text": "..."}`), reply is delivered through the VRM server |
| WS 🔒 | `/ws` | Chat status/events |
| GET | `/status` | Server and queue status |
| DELETE 🔒 | `/audio/cleanup` | Prune generated audio |
| GET 🔒 | `/memory` | Inspect memory (notes, notepad, episodes, core card) |
| POST 🔒 | `/memory/notes` | Add a note |
| PATCH / DELETE 🔒 | `/memory/notes/{id}` | Edit / delete a note |
| DELETE 🔒 | `/memory/notepad/{index}`, `/memory/episodes/{id}` | Remove notepad line / episode |

**VRM server (:8000)**: `GET /health`, `GET /` (info page), `POST /talk` 🔒 (audio + script to the clients),
`POST /set_state` 🔒, WS `/ws` (client events: `start_animation`, `set_state`, `set_expression`), WS `/ws_status`.

**Animation server (:8002)**: `GET /health`, `/animations/list`, `/animations/files`, `/api/manifest/{name}`,
`/poses/list`, `/api/poses/{id}` (GET/PUT 🔒/DELETE 🔒), `/timeline/{kind}/list`,
`/api/timeline/{kind}/{id}` (PUT 🔒 / DELETE 🔒) with `kind` = `clips` or `sequences`.

## 13. Web client and overlay

* **Status indicator**: Connected / Reconnecting / Disconnected and avatar state (Ready, Listening, Thinking, Speaking).
* **Text input** sends `POST /message`; errors keep the text in the box.
* **Settings (⚙)**: volume, mute, subtitles on/off and size, graphics quality (Automatic/Low/High), debug panel.
* **Enable sound** hint appears only when the browser blocks autoplay.
* **Debug panel** (`F2`): avatar FX, poses, animations/timeline editor, toon/shader tabs, physics, wind, bokeh,
  breathing, idle life, config, memory.
* **Overlay** (Electron): transparent, no controls, for OBS; `F10` toggles click-through / interactive.
* Portrait windows automatically pull the camera back.
* Client structure and troubleshooting: `client/README.md`.

## 14. Hidden and advanced features

| Feature | How |
|---|---|
| Debug panel | `F2` (or `debug.showPanel`); `Esc` closes the settings panel, then the memory panel |
| Overlay click-through | `F10` in the Electron overlay |
| API key in the browser | Open `http://localhost:8080/?api_key=YOUR_KEY` once; it is remembered and also used for text chat |
| Memory by voice/text | "remember that I have an exam on friday", "forget about the exam" - rule based, instant, stored with top importance, no LLM involved |
| Memory panel | Browse/edit notes in the client; arrow keys switch tabs, `Enter` saves, `Esc` cancels an edit |
| Edit configs from a shell | `cpmi_shell.bat` -> `config /show main_chat`, `config /edit tts_config --editor notepad` |
| Server shell commands | `nova /start [--no-tts] [--no-ui] [--no-ollama]`, `nova /status`, `dev /logs <service> --lines 100`, `dev /rag info`, `dev /venv info`, `default /cmd ...`, `default /powershell ...` (category, `/plugin`, arguments; tab completion and history) |
| Terminal chat | `server\text_client.py` and `scripts\clients\llm_cli.bat` |
| Config switch for the director | `beats.yaml: enabled`, no restart needed |
| Per-reply beat metrics | `server/logs/beats_metrics.jsonl` |
| Offline guarantee | `cd client && npm run check-offline` fails on any external URL or missing local package |
| Custom clips without restart | Save in the Animations tab; the LLM sees it within 5 s |
| Alternative persona | Add a preset under `presets:` in `character_config.yaml` |
| Alternate configs | Environment variables `*_CONFIG_PATH` (section 4.3) |
| Streaming TTS mode | `main_chat.yaml: tts.streaming: true` (sentence-wise playback, carry-over of active motions between chunks) |
| Alternative voice engine | Fish Audio Drama 3 through AudioCPP (`services_config.yaml: audiocpp`) |
| LoRA tooling | `fine_tune/` (train, merge to GGUF, inference) when present on your machine |

## 15. Security

* Servers bind to `127.0.0.1` by default (`config_hub/security.py`, `services_config.yaml`).
* `NOVA_API_KEY` set -> `/message`, `/talk`, `/set_state`, `/audio/cleanup`, `/memory/*`, write endpoints of the
  animation server and all WebSockets require the key (header `X-API-Key` or query `?api_key=`). The comparison is
  constant-time. Not set -> open (fine for loopback only).
* CORS is an allow-list (`cors_origins`), never `*`.
* The `.env` loader looks at the project `.env` and `server/process/llm_funcs/.env` and never overrides
  variables that are already set.
* Runtime data (history, memory, generated audio, logs) contains private conversation. Review `.docs/.gitignore`
  before publishing or archiving. `backup.py` excludes the usual large/private folders but is not a full backup.

## 16. Tests

There are two suites. Neither needs a GPU, Ollama, a TTS server or audio hardware.

### 16.1 Python (`services/tests`, pytest)

```bat
.venv\Scripts\activate.bat
python -m pytest services\tests -q               :: everything
python -m pytest services\tests\test_beats.py -q :: one file
python -m pytest services\tests -k "memory and not eval"
python -m ruff check .                            :: lint
python -m ruff format .                           :: format Python
npx prettier@3.10.3 --write "client/**/*.{js,mjs,css}"  :: format JavaScript and CSS (internet on first run)
```

`services/tests/conftest.py` puts the project root, `server/` and `server/process/` on `sys.path`, stubs
`sounddevice` / `soundfile` when PortAudio or libsndfile are missing, and removes `NOVA_API_KEY` before every test.
Tests run from the project root. Settings (`testpaths`, `pythonpath`, ruff rules: line length 110,
`E/F/W/B/I/UP` plus `BLE001`/`S110` for error handling) are in `pyproject.toml`; formatter settings for JavaScript are in `.prettierrc.json`, editor
settings in `.editorconfig`.

| File | Covers |
|---|---|
| `test_security.py` | API key header/query, constant-time check, CORS list, bind host |
| `test_config_hub.py` | YAML loading, service URL/port registry, path overrides |
| `test_chat_endpoints.py` | `/message` auth, validation and queue limit without LLM/TTS (lifespan deliberately not started) |
| `test_other_servers.py` | Smoke tests of the VRM and animation servers: auth, CORS, health |
| `test_poses_server.py` | Pose CRUD, validation, **seed poses in the repo** (needs `server_animation/poses`) |
| `test_parsing.py` | Tag parser: expressions, emotion, VFX, cues, unknown tags |
| `test_motion_tags.py` | `[MOTION]` toggling, allow-list, end-of-reply switch-off |
| `test_custom_animations.py` | Clip/sequence catalog, `[CUSTOM]` matching (exact, embedder, lexical) |
| `test_streaming_motion_custom.py` | Motion/custom carry-over and timing across stream chunks |
| `test_tts_client.py` | TTS client, output gain and peak limiter (needs a real `soundfile`) |
| `test_tts_directions.py` | Direction-cue extraction and stripping |
| `test_ollama_client.py` | Ollama/OpenAI-compatible client, retries, timeouts |
| `test_new_session.py` | A new session after server start must not treat old messages as the running history (new-session notice, open-loop reminders) |
| `test_audio_prune.py` | Old-audio pruning |
| `test_memory.py`, `test_memory_extractor.py`, `test_memory_dates.py`, `test_memory_commands.py`, `test_memory_session.py`, `test_memory_profile.py`, `test_memory_routes.py` | Store, extraction/grounding, date resolution, remember/forget commands, session lifecycle, profile/core card, `/memory` API |
| `memory_eval/` | Case-based memory evaluation (`cases.json` + `test_memory_eval.py`) |
| `test_beats.py` | Beat mode: config and registry, parsing, layer rules, cooldowns, pose hold/release, text patterns, density, fallback, restraint, failure safety, prompt size, **registry vs. real VFX ids** (`fixtures/vfx_catalog.json`) and **client motion catalog** |

Status of this checkout when run without your machine-local data: **250 passed, 1 skipped**; the known failures are
`test_tts_client.py` (two tests, need the real `soundfile` library) and `test_poses_server.py::test_seed_poses_in_repo_are_valid`
(needs the `server_animation/poses` folder, which is not part of source archives). A few tests create empty runtime
folders (`logs/`, `audio/`, `server_animation/*`); they are safe to delete.

### 16.2 JavaScript (`client/tests`, `node:test`)

```bat
cd client
npm install
npm test                        :: node --test
node --test tests\poseRunner.test.js
npm run check-offline
```

| Test | Covers |
|---|---|
| `animationTimeline`, `customAnimationRunner`, `poseRunner` | Timeline resolution, clip/sequence runner, pose hold and release |
| `responsePlayer`, `chatClient`, `webSocketManager`, `apiKey` | Playback of server replies, chat client errors, reconnect logic, API key handling |
| `motionTags`, `motionBlockBoneRotations`, `motionBlockLookDirection`, `poses` | Motion block math and pose normalization |
| `avatarVFXRuntime`, `toonSettings`, `springBonePhysics` | VFX runtime, toon presets, spring bones |
| `idleAnimationManager`, `idleLife`, `irisJellyIntegration` | Idle clips, gestures, eye motion |
| `lipSyncManager`, `lipSyncImprovements`, `subtitleTiming`, `textTags` | Lip sync, subtitle timing, tag stripping |
| `memoryClient`, `memoryView`, `quality`, `settings` | Memory API client and panel, quality profiles, settings storage |

`animationTimeline` and a few VFX tests need the bundled clip and VFX files; they fail on machines that lack them.
`npm run check-offline` is a separate guard: it fails when any `https://` address (except localhost) or a required
local package is found.

### 16.3 Beat simulator (not a test, but the fastest feedback loop)

`python scripts\maintenance\beat_simulator.py` prints a timeline for 30 standard sentences and the key metrics.
Change `beats.yaml` or `asset_registry.yaml`, run it again, compare the numbers.

## 17. Developer tools and maintenance

| Tool | Purpose |
|---|---|
| `scripts\maintenance\clear_pycache.bat` | Remove all `__pycache__` folders |
| `scripts\maintenance\list.py`, `map_project.py` | List files / generate a project map |
| `scripts\maintenance\backup.py`, `backup.py` | Zip of sources and configs (excludes venv, node_modules, audio, models, tools, fine_tune) |
| `scripts\installation\*` | Node/FFmpeg PATH helpers, Chatterbox installer, drive renaming helper |
| `services\CPMI\main.py` | Plugin shell (`<category> /<plugin> args`); plugins in `services/CPMI/plugins/{servers,clients,config,dev,default}` |
| `client\scripts\check-offline.mjs` | Offline guard |
| `fine_tune/` (machine-local) | `train.py`, `train_lora.py`, `merge-to-gguf.py`, `inference.py` for LoRA fine-tuning of the persona model |

Code conventions: flat imports (`chat_server`, `config_hub`) with a deliberate `sys.path` bootstrap in the entry
points (the code is not packaged); ruff ignores `E402` for that reason. Add a test whenever a parser, endpoint,
memory route, tag grammar or configuration default changes.

## 18. Troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| Status stays "Disconnected" | VRM server (8000) not running, or API key missing in the URL |
| "Chat server unreachable" | Main chat (9000) not running; for another origin add it to `cors_origins` |
| No audio | TTS server (8004) not running, wrong reference audio path, or browser autoplay block (click "Enable sound") |
| Ollama errors | `ollama serve` not running or the model from `llm_system_config.yaml` is not installed |
| ASR records nothing | Check `device` and thresholds in `asr_config.yaml` |
| 404 for the VRM file | Fix `paths.vrm`; file must be in `client/public/models/` |
| Modules fail to load | Opened through `file://`, or `npm install` missing |
| LLM never writes `[CUSTOM]`/`[MOTION]` tags | Small models ignore optional tags: use beat mode (section 9) |
| `[BEAT:x] dropped - not in beats.yaml` in the log | The model invented a word; add an alias in `beats.yaml` |
| Beat mode picks no VFX | Run `beat_simulator.py --validate --real` to see which registry lines match nothing |
| 401 responses | `NOVA_API_KEY` set on the server but not sent by the client |
| Stutter on weak GPU | Graphics quality "Low" in the settings |
| `ModuleNotFoundError` in tests | Activate `.venv` and run pytest from the project root |

## 19. Known limitations

* Windows-first; non-Windows use needs your own launchers.
* Beat mode is a proof of concept: timings are estimated from text length, sighing/IdleLife gestures are not wired
  to a script event, and `nova-v4` has not been fine-tuned on beat tags yet.
* No license file is included; add one before publishing.
* Bundled third-party tools (`tools/`) carry their own licenses.