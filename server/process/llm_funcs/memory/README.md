# Nova Memory

Four layers, from volatile to durable. Everything that calls a model runs in **one**
background thread – the chat path only reads (no LLM call in `retrieve_context`).

```
User message ──► retrieve_context()  ◄── Core Card, Open Loops, Notepad, Notes, Episode, Lore
       │                                     (Budget: prompt_budget_chars, default 1400 chars)
       ▼
   record()  ──► Rolling Window ──(overflow)──► Gist (summary of this session)
       │
       └──► Notepad (after every substantial message, background, JSON schema)
                 │  on every change to disk (memory/session_notepad.json)
                 ▼  close()
            Long-term notes (SQLite)  +  Episode (1–3 sentences per session)  ──► Core Card (automatic)
```

| File | Purpose |
|---|---|
| `store.py` | SQLite + FTS5: structured notes, key updates, maintenance, episodes, inspector API |
| `session.py` | Orchestration: window, gist, notepad, commands, prompt budget, worker, `close()` |
| `notepad.py` | Notepad of the current session (persisted, max. 15 lines) |
| `extractor.py` | Prompt, JSON schema, tolerant parsing, grounding, date normalization |
| `dates.py` | "friday", "in 3 days", "December 5" → absolute date (at write time) |
| `commands.py` | "remember that …" / "forget …" rule-based (no LLM) |

## Data model of a note
`kind` (fact/thread/person/moment), `text` (one English sentence about the user), optional
`subject`+`attr` (key: same combination ⇒ **new info replaces old**, the old one stays as
inactive history), `due_at` (resolved date ⇒ open loop until 1 day after), `importance` (1–3,
protected from pruning), `source` (`llm`/`notepad`/`user`/`manual`).

## Rules that should not be broken by accident
- Notes arise **only from user messages** and must consist of ≥ 60 % words that the user
  said (`extractor.is_grounded`). Nova's own replies are never used as a source.
- The model only copies the user's date words; the calculation happens in `dates.py`.
- `subject="user"` (or similar) never forms a key, otherwise unrelated notes replace each other.
- Never run embeddings/model calls inside a write transaction (locks the DB for the chat).
- No example sentence in the extraction prompt: small models copy it.

## Configuration (`character_files/pipeline/llm_system_config.yaml`, section `memory`)
`notepad` (on/off), `notepad_file`, `notepad_max_lines`, `episodes`, `prompt_budget_chars`,
`utility_model` (small neutral model for notes/summaries; empty = persona model),
`note_limit`, `retrieval_limit`, `min_score`, `semantic*`.
With `notepad: false` the old behavior applies (batch extraction every `extract_every_turns` messages).

## Crash safety
The notepad is on disk after every change. If a file is left over at startup (crash /
hard kill), its notes are adopted and saved as an episode "Interrupted session".
`close()` waits at most 30 s for the model.

## Inspector
`GET /memory`, `POST /memory/notes`, `PATCH|DELETE /memory/notes/{id}`, `DELETE /memory/notepad/{i}`,
`DELETE /memory/episodes/{id}` (all with API key). Frontend: 🧠 button → `client/src/ui/MemoryPanel.js`.

## Tests
```
pytest dev_tools/tests/test_memory*.py dev_tools/tests/test_new_session.py
pytest dev_tools/tests/memory_eval -s      # Recall / misses; run after ranking changes
cd client && node --test tests/memoryClient.test.js tests/memoryView.test.js
```
