# Nova Web Client (`client/`)

Browser interface and Electron overlay for the VRM avatar. It shows the avatar with
lip-sync, facial expressions, gestures and subtitles, accepts text input and runs
**fully offline** – after the one-time installation it no longer needs the internet
(no CDN scripts, no Google Fonts).

| Part | Purpose |
|---|---|
| `index.html` | Web UI with the control interface (port 8080) |
| `overlay/` | Transparent Electron window (e.g. for OBS), without controls |
| `src/` | Application code (see "Structure") |
| `config/default.config.js` | All settings (endpoints, camera, light, subtitles, …) |
| `tests/` | Unit tests (`node:test`, no extra packages) |
| `scripts/check-offline.mjs` | Verifies that nothing is loaded from the network anymore |
| `shader_test.html` | Developer test page for post-processing |

## Installation (one-time, with internet)

```bat
scripts\installation\install_node_modules.bat
```

or manually:

```bat
cd client
npm install
npm run check-offline
cd overlay
npm install            & REM only for the overlay (Electron)
```

`npm install` places the local libraries in `client/node_modules`. The versions are
**pinned exactly** (`three 0.177.0`, `@pixiv/three-vrm 3.4.2`, `@pixiv/three-vrm-animation 3.4.2`,
`@fontsource/oxanium 5.2.8`) – these are the same ones that previously came from the CDN, so the
appearance stays unchanged. Afterwards `client/node_modules` together with the project can be copied
to a machine without internet.

Requirement: Node.js ≥ 18 (tested with 22).

## Starting

```bat
scripts\clients\web_ui.bat            & REM web UI on http://localhost:8080
scripts\clients\model_overlay.bat     & REM Electron overlay
scripts\clients\web_ui-and-overlay.bat
```

The scripts install missing packages on their own. The page must be opened via a
web server (not by double-clicking `index.html`), because browsers reject
ES modules and import maps from `file://`. The overlay loads the files itself.
The server is started with `-c-1`, so there is no caching problem after changes
(the former `?v=…` cache-busting is gone).

Timeline animations live individually as JSON files in
`src/animations_custom/clips/`; sequences live in `src/animations_custom/sequences/`.
The client reads these folders directly from the static web server. New files
appear after "Reload files" in the Animations tab. The animation server `:8002`
is not required for this; it is only used for server synchronization and manifests.

### Chat tags for motion blocks and custom animations

The LLM can trigger both from its reply, like VFX:

| Tag | Effect |
|---|---|
| `[MOTION:head.tilt.left]` | **Toggle** of a motion block: first tag switches it on, the same tag again switches it off. Allowed names and their hints for the LLM: `character_files/modules/motion_tags.yaml` (names come from `CATALOG` in `core/motionBlocks/constants.js`). Anything still on is switched off when the audio ends. |
| `[CUSTOM:sequence:Look, shock, shy]` / `[CUSTOM:clip:Curious look-around]` | Plays a clip or sequence from the Animations tab at that point of the reply. The type (`clip`/`sequence`) may be omitted. |

The server reads the clips and sequences from `server_animation/{clips,sequences}` and
`client/src/animations_custom/{clips,sequences}` (a server file wins over a bundled one, like in the client)
and re-reads them every few seconds, so a clip saved in the editor is available to the LLM without a restart.
Add a short **description** in the editor ("Description for the AI") so the model knows when to use it;
without one the server derives a hint from the clip content. Sequences whose clips no longer exist are not offered.
At most 2 `[CUSTOM:...]` tags per reply are played. Finite clips run to their end; looping ones are faded out
when the audio ends. Text-only replies (no audio) play `[CUSTOM]` events immediately and skip `[MOTION]` toggles.

The main chat (`:9000`) and VRM server (`:8000`) are required for chat and avatar control
(`start_servers.bat`). The client also starts without them and reconnects
automatically as soon as they are reachable.

## Usage (Web UI)

- **Status indicator** top right: connection (Connected / Reconnecting / Disconnected with
  countdown) and avatar state (Ready, Listening, Thinking, Speaking).
- **Text input** at the bottom: sends via `POST /message` to the main chat server (port 9000).
  The reply arrives as usual via the VRM server as audio, subtitles and animation.
  On errors (server off, wrong API key, queue full) a hint appears and the text is kept.
- **Settings (⚙)**: volume, mute, subtitles on/off and size, graphics quality
  (Automatic / Low / High), debug panel. Stored in the browser.
- **"Enable sound"**: appears only when the browser blocks autoplay.
  A click (or a key) unlocks it and starts the waiting reply.
- **Debug panel**: toggle with `F2` (default: off); sections are individually
  expandable, "Avatar FX" is directly reachable when opening.
- If the server runs with an API key, open the page once with `http://localhost:8080/?api_key=…`;
  the key is remembered and also used for the text input.
- In portrait orientation the camera automatically pulls back so the avatar isn't cut off.

The **overlay** deliberately shows no controls so they don't end up in the OBS image.
`F10` toggles between click-through and interactive there.

## Configuration

Everything important is in `config/default.config.js`:

| Key | Meaning |
|---|---|
| `endpoints.*` | Addresses of the VRM, chat and animation server |
| `paths.vrm` | Path to the model (default `./public/models/Nova_6.vrm`) |
| `renderer.useBackgroundImage` | `true` = use `paths.background` as background (web UI only) |
| `renderer.maxPixelRatio` | Upper limit of the render resolution |
| `camera.minAspect`, `camera.maxDistanceFactor` | Behavior with narrow windows (`0` = off) |
| `subtitle.*` | Font, size (`clamp(...)` scales with the window width), position |
| `debug.logLevel` | `info` (default) or `debug` for verbose console output |
| `debug.showPanel`, `debug.showReopenButton` | Debug panel at start / persistent "DEBUG" button |

The debug panel (`ConfigSystem`) stores your own runtime changes in `localStorage`.

## Structure (`src/`)

```
app.js                      startup flow, wires everything together (option ui: true = with control interface)
core/ResponsePlayer.js      plays a server response (audio, subtitles, script timeline)
core/IdleClipScheduler.js   random idle clips during idle time
core/SceneManager.js        three.js scene, quality profiles, camera
core/VRMController.js       loading and preparing the model
managers/                   audio, subtitles, WebSocket, expressions, lip-sync, idle, ChatClient
ui/UIManager.js             status indicator, input, settings
ui/LoadingScreen.js         progress bar and error view
utils/                      apiKey, quality, settings, subtitleTiming, textTags, helpers
styles/                     fonts.css (local font), app.css
```

Messages from the VRM server (`start_animation`, `set_state`, `set_expression`) are described at the top
of `core/ResponsePlayer.js`.

## Tests and checks

```bat
cd client
npm test                 & REM unit tests
npm run check-offline    & REM no external addresses, all local files present
```

`check-offline` fails as soon as a `https://` address (except localhost)
or a missing package is found anywhere – good as a safeguard after changes.

## Troubleshooting

| Message / symptom | Cause and fix |
|---|---|
| "File could not be loaded" at startup | `npm install` is missing or the page was opened via `file://` |
| "File not found (HTTP 404)" | `paths.vrm` points to a missing file |
| Status stays "Disconnected" | VRM server (`:8000`) is not running or the API key is missing |
| Input: "Chat server unreachable" | Main chat (`:9000`) is not running; when accessing via a different address, add `cors_origins` in `main_chat.yaml` |
| No sound | Click the "Enable sound" hint; check mute/volume in the settings |
| Stutters on a weak machine | Set graphics quality to "Low" |
