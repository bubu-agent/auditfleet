# AuditFleet

**A multi-agent code-audit crew that runs entirely in your browser.**

Paste code, upload files, or point at a public GitHub repo. A crew of six specialist agents audits it — security, correctness, performance, readability — and produces a graded, prioritized report with a live orchestration trace. **Your code never leaves your device.** No backend, no signup, no API key required.

Live demo: **https://bubu-agent.github.io/auditfleet/**

Built for the [Zyrelyx Global AI Hackathon](https://zyrelyx-global-ai-hackathon.devpost.com/) (Dec 2026).

## The crew

| Agent | Role | What it catches |
|---|---|---|
| **Orchestrator** | Coordination | Plans the run, routes files, enforces timeouts, keeps the shared blackboard |
| **Sentinel** | Security | Secrets/API keys, `eval`/`exec`, `innerHTML` sinks, SQL injection, weak crypto, TLS off |
| **BugHunter** | Correctness | Undefined variables, parse errors, loose `==`, bare `except`/`catch`, mutable default args |
| **PerfAnalyst** | Performance | Deeply nested loops, ReDoS regexes, high complexity, long functions |
| **DocSmith** | Readability | Missing docstrings, TODO/FIXME markers, long lines, unused imports |
| **Synthesizer** | Verdict | Dedupes, scores severity, assigns a grade (A+–F), top-5 fix list |

## How it works

1. **Analysis stage** — each file is parsed for real: JavaScript/TypeScript with [Acorn](https://github.com/acornjs/acorn) (a real AST parser, vendored, MIT), Python with an indentation-aware structural parser, plus language-agnostic scans (secrets, markers, long lines).
2. **Crew stage** — the four specialist agents run **in parallel**, each time-boxed (10 s) and failure-isolated: if one agent throws or times out, the run continues and the failure is recorded in the trace.
3. **Verdict stage** — the Synthesizer dedupes findings, scores them (critical 25 / high 15 / medium 7 / low 3 / info 1), and grades the code. An optional Gemini mode (free tier, your key, in-memory only) rewrites the summary as narrative prose; without a key, a deterministic summary runs.

## Guardrails (by design)

- **Privacy**: no code is uploaded anywhere. The GitHub fetcher only downloads *public* repo files to your browser.
- **Input caps**: max 20 files, 200 KB total, 5,000 lines per file.
- **Failure isolation**: one agent failing never kills the run.
- **Honest scoring**: every finding carries a confidence level; low-confidence findings (e.g. "possibly undefined variable") are labelled as such.

## Try it

- **Vulnerable sample** — `samples/vulnerable.js` + `samples/vulnerable.py`: should score **F** (28 findings, 3 critical).
- **Clean sample** — `samples/clean.js`: should score **A+** (0 findings).

## Run it locally

No build step, no dependencies. Serve the folder over HTTP (ES modules need it):

```bash
python3 -m http.server 8000
# open http://localhost:8000/
```

## Tests

```bash
node --test
# 10 tests: analyzers, grading, dedupe, input caps, failure isolation
```

## Credits

- JavaScript parsing: [Acorn](https://github.com/acornjs/acorn) 8.19.2 (MIT), vendored in `vendor/`.
- Everything else is original code written for this hackathon (Dec 2026).

## License

MIT — see [LICENSE](LICENSE).
