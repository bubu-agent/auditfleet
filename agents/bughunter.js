// AuditFleet agent: BugHunter — correctness specialist.
// Owns: undefined variables, parse errors, loose equality, bare catches/excepts,
// mutable defaults, unclosed resources, var hoisting.

const OWN_RULES = new Set([
  'js-parse-error', 'js-undefined-var', 'js-loose-eq', 'js-bare-catch', 'js-var',
  'py-mutable-default', 'py-bare-except', 'py-open-no-with',
]);

export const AGENT = { id: 'bughunter', name: 'BugHunter', role: 'Correctness', color: '#f76b15' };

/** @param {Array} files */
export async function run(files) {
  const findings = [];
  for (const f of files) {
    const pool = [
      ...(f.analysis.generic?.findings || []),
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
      ? 'No correctness defects detected.'
      : `${findings.length} correctness finding(s).`,
  };
}
