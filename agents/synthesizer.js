// AuditFleet agent: Synthesizer — verdict specialist.
// Deduplicates findings, scores severity, assigns a grade, and writes the
// narrative summary. Deterministic by default; an optional LLM mode (Gemini,
// user-supplied key) can rewrite the summary — never required.

export const AGENT = { id: 'synthesizer', name: 'Synthesizer', role: 'Verdict', color: '#8e4ec6' };

export const SEVERITY_WEIGHTS = { critical: 25, high: 15, medium: 7, low: 3, info: 1 };

export function gradeFor(score) {
  if (score === 0) return { grade: 'A+', label: 'Excellent' };
  if (score <= 10) return { grade: 'A', label: 'Very good' };
  if (score <= 25) return { grade: 'B', label: 'Good, with fixes to make' };
  if (score <= 50) return { grade: 'C', label: 'Needs work' };
  if (score <= 80) return { grade: 'D', label: 'Significant issues' };
  return { grade: 'F', label: 'Do not ship as-is' };
}

export function dedupe(findings) {
  const seen = new Set();
  const out = [];
  for (const f of findings) {
    const key = `${f.rule}|${f.file}|${f.line}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(f);
  }
  return out;
}

/**
 * @param {Array} allFindings — findings from every specialist agent
 * @param {object} meta — { files, totalLines, durationMs }
 * @param {object} [llm] — optional { summarize: async (prompt) => string }
 */
export async function run(allFindings, meta, llm) {
  const findings = dedupe(allFindings);
  const bySeverity = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
  for (const f of findings) if (bySeverity[f.severity] !== undefined) bySeverity[f.severity]++;
  const score = findings.reduce((s, f) => s + (SEVERITY_WEIGHTS[f.severity] || 0), 0);
  const { grade, label } = gradeFor(score);

  const byAgent = {};
  for (const f of findings) byAgent[f.agent] = (byAgent[f.agent] || 0) + 1;

  const topFixes = [...findings]
    .sort((a, b) => (SEVERITY_WEIGHTS[b.severity] || 0) - (SEVERITY_WEIGHTS[a.severity] || 0))
    .slice(0, 5)
    .map((f) => ({ rule: f.rule, severity: f.severity, title: f.title, file: f.file, line: f.line, suggestion: f.suggestion }));

  let summary = deterministicSummary({ findings, bySeverity, score, grade, label, meta, byAgent });
  let llmUsed = false;
  if (llm && typeof llm.summarize === 'function') {
    try {
      const text = await llm.summarize(summary, findings.slice(0, 30));
      if (typeof text === 'string' && text.trim().length > 40) {
        summary = text.trim();
        llmUsed = true;
      }
    } catch {
      // LLM failure is non-fatal: keep the deterministic summary.
    }
  }

  return {
    agent: AGENT.id,
    findings: [],
    verdict: { grade, label, score, bySeverity, byAgent, topFixes, summary, llmUsed, totalFindings: findings.length, files: meta.files, totalLines: meta.totalLines, durationMs: meta.durationMs },
    stats: { totalFindings: findings.length, score },
    notes: `Grade ${grade} — ${label}. ${findings.length} finding(s) across ${meta.files} file(s).`,
  };
}

function deterministicSummary({ findings, bySeverity, score, grade, label, meta, byAgent }) {
  const parts = [];
  parts.push(`AuditFleet reviewed ${meta.files} file(s) (${meta.totalLines} lines) and found ${findings.length} issue(s): ` +
    `${bySeverity.critical} critical, ${bySeverity.high} high, ${bySeverity.medium} medium, ${bySeverity.low} low, ${bySeverity.info} info. ` +
    `Overall grade ${grade} (${label}), risk score ${score}.`);
  const loudest = Object.entries(byAgent).sort((a, b) => b[1] - a[1])[0];
  if (loudest) parts.push(`Most findings came from ${loudest[0]} (${loudest[1]}).`);
  if (bySeverity.critical > 0) {
    parts.push(`Fix the ${bySeverity.critical} critical issue(s) first — they are security defects that should block a release.`);
  } else if (bySeverity.high > 0) {
    parts.push(`No critical issues, but ${bySeverity.high} high-severity item(s) deserve attention before shipping.`);
  } else if (findings.length === 0) {
    parts.push('Nothing blocking found. Keep the good habits.');
  } else {
    parts.push('Issues are minor — address them as part of normal cleanup.');
  }
  return parts.join(' ');
}
