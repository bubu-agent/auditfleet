// AuditFleet — Orchestrator.
// The multi-agent coordination layer: plans the run, fans work out to specialist
// agents in parallel, isolates failures, enforces timeouts, keeps the shared
// blackboard, and hands the findings to the Synthesizer for a verdict.
//
// Guardrails (explicit, by design):
// - Per-agent timeout (default 10s): a slow agent is killed, the run continues.
// - Failure isolation: an agent throwing never kills the run; the failure is
//   recorded in the trace and the other agents' findings still count.
// - Input caps: max 20 files, max 200 KB total, max 5,000 lines per file.
// - Deterministic core: no network calls during analysis; the optional LLM
//   mode only touches the Synthesizer's summary text.

import { analyzeGeneric } from '../analyzers/generic.js';
import { parsePython, analyzePython } from '../analyzers/python.js';
import { parseJS, analyzeJS } from '../analyzers/js-ast.js';
import * as sentinel from './sentinel.js';
import * as bughunter from './bughunter.js';
import * as perf from './perf.js';
import * as docsmith from './docsmith.js';
import * as synthesizer from './synthesizer.js';

export const LIMITS = { maxFiles: 20, maxTotalBytes: 200 * 1024, maxLinesPerFile: 5000 };
export const AGENT_TIMEOUT_MS = 10000;

export const CREW = [sentinel, bughunter, perf, docsmith];

export function detectLanguage(fileName, code) {
  const ext = (fileName.split('.').pop() || '').toLowerCase();
  if (['js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx'].includes(ext)) return 'javascript';
  if (ext === 'py') return 'python';
  if (ext === 'json') return 'json';
  if (['md', 'txt'].includes(ext)) return 'text';
  if (/^\s*(import|from|def |class |#)/m.test(code) && /:\s*$|def\s+\w+\(/.test(code)) return 'python';
  return 'text';
}

/**
 * Run a full audit.
 * @param {Array<{name:string, code:string}>} inputFiles
 * @param {object} opts — { acorn, onTrace?: (event) => void, llm?: { summarize }, timeoutMs?: number }
 * @returns {Promise<{ findings: Array, verdict: object, trace: Array, stats: object }>}
 */
export async function audit(inputFiles, opts = {}) {
  const started = Date.now();
  const trace = [];
  const emit = (event) => {
    const e = { t: Date.now() - started, ...event };
    trace.push(e);
    if (typeof opts.onTrace === 'function') opts.onTrace(e);
  };

  const timeoutMs = opts.timeoutMs || AGENT_TIMEOUT_MS;

  // --- Input caps (guardrail) ---
  let files = inputFiles.slice(0, LIMITS.maxFiles);
  let totalBytes = 0;
  files = files.filter((f) => {
    totalBytes += new Blob([f.code]).size;
    return totalBytes <= LIMITS.maxTotalBytes;
  });
  files = files.map((f) => ({
    ...f,
    code: f.code.split('\n').slice(0, LIMITS.maxLinesPerFile).join('\n'),
    language: detectLanguage(f.name, f.code),
  }));
  emit({ agent: 'orchestrator', event: 'plan', detail: `${files.length} file(s) accepted (${inputFiles.length} provided), ${files.map((f) => `${f.name} [${f.language}]`).join(', ')}` });

  // --- Stage 1: per-file analysis (the "tools" each agent will read) ---
  const analyzed = [];
  for (const f of files) {
    const analysis = {};
    emit({ agent: 'orchestrator', event: 'analyze-start', detail: f.name });
    analysis.generic = analyzeGeneric(f.code, f.name);
    if (f.language === 'javascript' && opts.acorn) {
      const facts = parseJS(opts.acorn, f.code, f.name);
      analysis.js = analyzeJS(facts, f.code, f.name);
      analysis.jsFacts = facts;
    }
    if (f.language === 'python') {
      const facts = parsePython(f.code, f.name);
      analysis.py = analyzePython(f.code, f.name, facts);
      analysis.pyFacts = facts;
    }
    emit({ agent: 'orchestrator', event: 'analyze-done', detail: `${f.name}: ${(analysis.generic?.findings.length || 0) + (analysis.js?.findings.length || 0) + (analysis.py?.findings.length || 0)} raw signals` });
    analyzed.push({ ...f, analysis });
  }

  // --- Stage 2: specialist agents in parallel, isolated + timed ---
  emit({ agent: 'orchestrator', event: 'crew-start', detail: `Dispatching ${CREW.length} specialist agents in parallel` });
  const agentRuns = CREW.map((mod) => runAgentWithTimeout(mod, analyzed, timeoutMs, emit));
  const agentResults = await Promise.all(agentRuns);
  const allFindings = [];
  for (const r of agentResults) {
    if (r.ok) {
      allFindings.push(...r.result.findings);
      emit({ agent: r.result.agent, event: 'done', detail: r.result.notes });
    } else {
      emit({ agent: r.agentId, event: 'failed', detail: r.error });
    }
  }

  // --- Stage 3: verdict ---
  emit({ agent: 'synthesizer', event: 'start', detail: 'Deduplicating, scoring, grading' });
  const totalLines = analyzed.reduce((s, f) => s + f.code.split('\n').length, 0);
  const verdictResult = await synthesizer.run(allFindings, {
    files: analyzed.length, totalLines, durationMs: Date.now() - started,
  }, opts.llm || null);
  emit({ agent: 'synthesizer', event: 'done', detail: verdictResult.notes });

  const findings = synthesizer.dedupe(allFindings);
  return {
    findings,
    verdict: verdictResult.verdict,
    trace,
    stats: {
      files: analyzed.length, totalLines, durationMs: Date.now() - started,
      agentResults: agentResults.map((r) => ({ agent: r.agentId, ok: r.ok, findings: r.ok ? r.result.findings.length : 0, error: r.error || null })),
    },
  };
}

async function runAgentWithTimeout(mod, files, timeoutMs, emit) {
  const agentId = mod.AGENT.id;
  emit({ agent: agentId, event: 'start', detail: `${mod.AGENT.name} (${mod.AGENT.role}) scanning ${files.length} file(s)` });
  const timeout = new Promise((resolve) => setTimeout(() => resolve({ timeout: true }), timeoutMs));
  try {
    const result = await Promise.race([mod.run(files), timeout]);
    if (result && result.timeout) return { ok: false, agentId, error: `Timed out after ${timeoutMs}ms — findings discarded, run continued` };
    return { ok: true, agentId, result };
  } catch (err) {
    return { ok: false, agentId, error: `Threw ${err?.message || String(err)} — isolated, run continued` };
  }
}
