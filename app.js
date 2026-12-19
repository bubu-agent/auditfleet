// AuditFleet — app wiring (browser only).
// Imports the orchestrator + GitHub fetcher as ES modules.
// The Gemini LLM mode is optional: a user-supplied key, kept in memory only
// (never written to localStorage, never sent anywhere except Google's API).

import { audit } from './agents/orchestrator.js';
import { fetchRepoFiles } from './github.js';

const $ = (sel) => document.querySelector(sel);
const state = { files: [], lastResult: null, geminiKey: '' };

const SEVERITY_ORDER = ['critical', 'high', 'medium', 'low', 'info'];
const SEVERITY_LABEL = { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low', info: 'Info' };

// ---------- input tabs ----------
document.querySelectorAll('.tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((t) => t.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
    tab.classList.add('active');
    document.getElementById('panel-' + tab.dataset.tab).classList.add('active');
  });
});

// ---------- file list rendering ----------
function renderFiles() {
  const list = $('#file-list');
  if (state.files.length === 0) {
    list.innerHTML = '<li class="empty">No files yet — paste code, upload files, load a sample, or fetch a repo.</li>';
  } else {
    list.innerHTML = state.files.map((f, i) =>
      `<li><span class="fname">${escapeHtml(f.name)}</span><span class="fmeta">${f.code.split('\n').length} lines</span><button data-i="${i}" class="rm" title="Remove">×</button></li>`).join('');
    list.querySelectorAll('.rm').forEach((b) => b.addEventListener('click', () => {
      state.files.splice(Number(b.dataset.i), 1);
      renderFiles();
      updateRunButton();
    }));
  }
  updateRunButton();
}

function updateRunButton() {
  $('#run-btn').disabled = state.files.length === 0;
  $('#run-btn').textContent = state.files.length === 0 ? 'Add code to audit' : `Run audit crew (${state.files.length} file${state.files.length > 1 ? 's' : ''})`;
}

function addFile(name, code) {
  if (!code || !code.trim()) return;
  const existing = state.files.findIndex((f) => f.name === name);
  if (existing >= 0) state.files[existing] = { name, code };
  else state.files.push({ name, code });
  renderFiles();
}

// ---------- paste ----------
$('#add-paste').addEventListener('click', () => {
  const code = $('#paste-code').value;
  const name = $('#paste-name').value.trim() || 'pasted-code.js';
  if (!code.trim()) { setStatus('Paste some code first.', true); return; }
  addFile(name, code);
  setStatus(`Added ${name}.`);
});

// ---------- upload ----------
$('#upload-input').addEventListener('change', async (e) => {
  for (const file of e.target.files) {
    if (file.size > 100 * 1024) { setStatus(`${file.name} is over 100 KB — skipped.`, true); continue; }
    addFile(file.name, await file.text());
  }
  setStatus('Files added.');
  e.target.value = '';
});

// ---------- samples ----------
document.querySelectorAll('[data-sample]').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const url = btn.dataset.sample;
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      addFile(url.split('/').pop(), await res.text());
      setStatus(`Loaded sample ${url.split('/').pop()}.`);
    } catch (err) {
      setStatus('Could not load the sample: ' + err.message, true);
    }
  });
});

// ---------- GitHub ----------
$('#fetch-repo').addEventListener('click', async () => {
  const url = $('#repo-url').value.trim();
  if (!url) { setStatus('Enter a GitHub repo URL first.', true); return; }
  setStatus('Fetching repo…');
  try {
    const { files, truncated } = await fetchRepoFiles(url, (m) => setStatus(m));
    files.forEach((f) => addFile(f.name, f.code));
    setStatus(`Fetched ${files.length} file(s)${truncated ? ' (capped at the 200 KB budget)' : ''}.`);
  } catch (err) {
    setStatus(err.message, true);
  }
});

// ---------- Gemini (optional LLM mode) ----------
$('#gemini-key').addEventListener('input', (e) => {
  state.geminiKey = e.target.value.trim();
  $('#llm-status').textContent = state.geminiKey
    ? 'LLM mode ON — Synthesizer will ask Gemini to write the summary (key stays in memory, never saved).'
    : 'LLM mode off — deterministic summary. Paste a free Gemini API key to enable narrative synthesis.';
});

function buildLlm() {
  if (!state.geminiKey) return null;
  return {
    summarize: async (deterministicSummary, findings) => {
      const prompt = `You are a senior code-review lead. Rewrite this audit summary as 3-5 crisp sentences for a developer, keeping every number exact. Do not invent issues that are not listed. Deterministic summary: ${deterministicSummary} Top findings: ${findings.map((f) => `[${f.severity}] ${f.title} (${f.file}:${f.line})`).join('; ')}`;
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(state.geminiKey)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
      });
      if (!res.ok) throw new Error('Gemini HTTP ' + res.status);
      const json = await res.json();
      return json?.candidates?.[0]?.content?.parts?.map((p) => p.text).join('') || '';
    },
  };
}

// ---------- run ----------
$('#run-btn').addEventListener('click', async () => {
  if (state.files.length === 0) return;
  const btn = $('#run-btn');
  btn.disabled = true;
  btn.textContent = 'Crew is auditing…';
  $('#trace').innerHTML = '';
  $('#report').innerHTML = '<p class="muted">Running…</p>';
  setStatus('Audit started — agents dispatched in parallel.');

  const traceEl = $('#trace');
  const onTrace = (e) => {
    const div = document.createElement('div');
    div.className = 'trace-line';
    div.innerHTML = `<span class="t">${(e.t / 1000).toFixed(1)}s</span> <span class="a">${escapeHtml(e.agent)}</span> <span class="ev ${e.event}">${escapeHtml(e.event)}</span> <span class="d">${escapeHtml(e.detail)}</span>`;
    traceEl.appendChild(div);
    traceEl.scrollTop = traceEl.scrollHeight;
  };

  try {
    const result = await audit(state.files, { acorn: window.acorn, onTrace, llm: buildLlm() });
    state.lastResult = result;
    renderReport(result);
    setStatus(`Done in ${(result.stats.durationMs / 1000).toFixed(1)}s — grade ${result.verdict.grade}, ${result.verdict.totalFindings} finding(s).`);
  } catch (err) {
    $('#report').innerHTML = `<p class="error">Audit failed: ${escapeHtml(err.message)}</p>`;
    setStatus('Audit failed: ' + err.message, true);
  } finally {
    btn.disabled = false;
    updateRunButton();
  }
});

// ---------- report rendering ----------
function renderReport(result) {
  const v = result.verdict;
  const sev = (s) => `<span class="pill ${s}">${SEVERITY_LABEL[s]} ${v.bySeverity[s]}</span>`;
  const groups = {};
  for (const f of result.findings) (groups[f.agent] = groups[f.agent] || []).push(f);
  const agentNames = { sentinel: 'Sentinel · Security', bughunter: 'BugHunter · Correctness', perf: 'PerfAnalyst · Performance', docsmith: 'DocSmith · Readability' };

  $('#report').innerHTML = `
    <div class="grade-row">
      <div class="grade ${v.grade.replace('+', 'p')}">${v.grade}</div>
      <div>
        <div class="grade-label">${escapeHtml(v.label)}</div>
        <div class="grade-sub">Risk score ${v.score} · ${v.totalFindings} finding(s) · ${v.files} file(s) · ${v.totalLines} lines · ${(result.stats.durationMs / 1000).toFixed(1)}s</div>
        <div class="pills">${SEVERITY_ORDER.map(sev).join('')}</div>
      </div>
    </div>
    <p class="summary">${escapeHtml(v.summary)}</p>
    ${v.llmUsed ? '<p class="muted">Summary written by Gemini (LLM mode).</p>' : ''}
    <h3>Top fixes</h3>
    <ol class="top-fixes">${v.topFixes.map((f) => `<li><b>[${f.severity}]</b> ${escapeHtml(f.title)} — <code>${escapeHtml(f.file)}:${f.line}</code><br><span class="muted">${escapeHtml(f.suggestion)}</span></li>`).join('') || '<li>Nothing to fix.</li>'}</ol>
    <h3>Findings by agent</h3>
    ${Object.entries(groups).map(([agent, list]) => `
      <details open>
        <summary><b>${escapeHtml(agentNames[agent] || agent)}</b> — ${list.length} finding(s)</summary>
        <ul class="findings">
          ${list.sort((a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity)).map((f) => `
            <li>
              <span class="pill ${f.severity}">${f.severity}</span>
              <b>${escapeHtml(f.title)}</b> <code>${escapeHtml(f.file)}:${f.line}</code>
              <div class="muted">${escapeHtml(f.detail)}</div>
              <div class="sugg">Fix: ${escapeHtml(f.suggestion)}</div>
            </li>`).join('')}
        </ul>
      </details>`).join('')}
    <h3>Agent run status</h3>
    <ul class="muted">${result.stats.agentResults.map((r) => `<li>${escapeHtml(r.agent)}: ${r.ok ? `ok, ${r.findings} finding(s)` : `FAILED — ${escapeHtml(r.error)}`}</li>`).join('')}</ul>
    <button id="export-md">Export report as Markdown</button>
    <button id="export-json">Export report as JSON</button>
  `;

  $('#export-md').addEventListener('click', () => download('auditfleet-report.md', toMarkdown(result), 'text/markdown'));
  $('#export-json').addEventListener('click', () => download('auditfleet-report.json', JSON.stringify({ verdict: v, findings: result.findings }, null, 2), 'application/json'));
}

function toMarkdown(result) {
  const v = result.verdict;
  const lines = [`# AuditFleet report`, ``, `**Grade ${v.grade} (${v.label})** — risk score ${v.score}, ${v.totalFindings} finding(s) across ${v.files} file(s).`, ``, v.summary, ``, `## Findings`, ``];
  for (const f of result.findings) {
    lines.push(`- **[${f.severity}]** ${f.title} — \`${f.file}:${f.line}\` (${f.agent})`);
    lines.push(`  - ${f.detail}`);
    lines.push(`  - Fix: ${f.suggestion}`);
  }
  lines.push('', `_Generated by AuditFleet — code never left the browser._`);
  return lines.join('\n');
}

function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

function setStatus(msg, isError) {
  const el = $('#status');
  el.textContent = msg;
  el.className = isError ? 'status error' : 'status';
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

renderFiles();
