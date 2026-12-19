// AuditFleet agent: PerfAnalyst — performance specialist.
// Owns: nested loops, regex DoS, high complexity, long functions.

const OWN_RULES = new Set([
  'js-deep-nesting', 'js-redos', 'js-complexity', 'js-long-function',
  'py-complexity', 'py-long-function',
]);

export const AGENT = { id: 'perf', name: 'PerfAnalyst', role: 'Performance', color: '#0090ff' };

/** @param {Array} files */
export async function run(files) {
  const findings = [];
  for (const f of files) {
    const pool = [
      ...(f.analysis.js?.findings || []),
      ...(f.analysis.py?.findings || []),
    ];
    for (const x of pool) {
      if (OWN_RULES.has(x.rule)) findings.push({ ...x, agent: AGENT.id });
    }
  }
  return {
    agent: AGENT.id,
    findings,
    stats: { filesScanned: files.length },
    notes: findings.length === 0
      ? 'No performance hotspots detected.'
      : `${findings.length} performance finding(s).`,
  };
}
