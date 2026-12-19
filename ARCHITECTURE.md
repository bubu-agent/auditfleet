# AuditFleet — Architecture

## Overview

AuditFleet is a **frontend-only multi-agent system**. There is no backend, no database, and no API key in the repo. The entire audit pipeline runs in the user's browser as ES modules, served as static files (GitHub Pages).

```
index.html ──► app.js (UI wiring, input tabs, report rendering)
                │
                ▼
        agents/orchestrator.js ──► analyzers/*.js (the "tools")
                │                        ├── generic.js  (secrets, TODOs, long lines)
                │                        ├── js-ast.js   (Acorn AST: calls, vars, loops)
                │                        └── python.js   (indentation-aware structure)
                ▼
        ┌──────────────────────────────────────────────┐
        │  Crew (parallel, isolated, time-boxed 10 s)  │
        │  Sentinel · BugHunter · PerfAnalyst · DocSmith│
        └──────────────────────┬───────────────────────┘
                               ▼
                    agents/synthesizer.js
                    (dedupe → score → grade → summary)
```

## The blackboard

Agents do not talk to each other directly. They read from a shared **blackboard**: per-file analysis outputs (`generic`, `js`, `py` findings plus structural facts). Each agent owns a set of rules and claims only its own findings. The Synthesizer is the only agent that writes the final verdict. This keeps agents decoupled and independently testable — every agent is a pure function of `(files) → { findings, stats, notes }`.

## Orchestration & fault tolerance

The Orchestrator (`agents/orchestrator.js`) enforces three explicit guardrails:

1. **Per-agent timeout (10 s)** — a slow agent is abandoned; the run continues.
2. **Failure isolation** — an agent that throws is caught, recorded in the trace as `failed`, and the other agents' findings still count.
3. **Input caps** — max 20 files, 200 KB total, 5,000 lines per file. Oversized input is truncated with a note, never silently dropped.

The live **trace log** in the UI records every stage (`plan → analyze → crew-start → agent done/failed → verdict`), so the orchestration is inspectable, not a black box.

## Analysis depth

- **JavaScript/TypeScript**: real AST via Acorn 8.19.2 (vendored, MIT). The walker collects functions (with cyclomatic complexity), call sites, variable declarations vs. references (parameters and function names count as declared; object-literal keys are not mistaken for variable uses), loop nesting depth, assignments (`innerHTML` etc.), string literals (SQL detection), and regex literals (ReDoS patterns).
- **Python**: indentation-aware structural parser — functions (params, body size, complexity, docstrings, returns), imports, call sites — plus line-level rules (mutable defaults, bare `except:`, `os.system`, `shell=True`, `pickle`, weak hashes, SQL string formatting, `open()` without `with`).
- **Any text**: secret patterns (AWS keys, GitHub/Slack/Stripe tokens, private keys, JWTs, hardcoded credentials, DB URLs with passwords), TODO/FIXME/HACK markers, long lines.

## Scoring

Severity weights: critical 25, high 15, medium 7, low 3, info 1.
Grades: 0 → A+, ≤10 → A, ≤25 → B, ≤50 → C, ≤80 → D, >80 → F.

## Optional LLM mode

The Synthesizer accepts an optional `llm.summarize` hook. The UI wires it to Google's Gemini API (free tier) using a **user-supplied key kept in memory only** — never written to storage, never logged, sent only to Google's API. If the key is absent or the call fails, the deterministic summary is used. The LLM never sees code — only the deterministic summary text and the top findings list.

## Data sources

- **GitHub fetcher** (`github.js`): public repos only, via the unauthenticated GitHub REST API (60 req/hour). Caps at 20 files / 200 KB, skips `node_modules`, `dist`, `vendor`, etc. Rate-limit errors are surfaced honestly to the user.
- **Samples** (`samples/`): deliberately vulnerable JS/Python files and one clean JS file, used by the demo and the test suite.

## What it is not

- Not a replacement for a full SAST suite: it is a fast, private first pass. Low-confidence findings are labelled as such ("possibly undefined variable").
- No fabricated results: every finding cites a real file and line; the demo video shows a real run.

## File map

| Path | What it is |
|---|---|
| `index.html`, `styles.css` | UI shell + dark theme |
| `app.js` | UI wiring, input tabs, GitHub fetch, Gemini hook, report rendering/export |
| `agents/orchestrator.js` | Planning, fan-out, timeouts, isolation, caps, trace |
| `agents/sentinel.js` | Security rules |
| `agents/bughunter.js` | Correctness rules |
| `agents/perf.js` | Performance rules |
| `agents/docsmith.js` | Readability rules |
| `agents/synthesizer.js` | Dedupe, scoring, grading, summary |
| `analyzers/generic.js` | Secrets, markers, long lines |
| `analyzers/js-ast.js` | Acorn AST walker + JS rules |
| `analyzers/python.js` | Python structural parser + rules |
| `github.js` | Public-repo fetcher |
| `vendor/acorn.js` | Acorn 8.19.2 (MIT, vendored) |
| `samples/` | Demo inputs (vulnerable.js, vulnerable.py, clean.js) |
| `tests/` | Node test suite (`node --test`, 10 tests) |
