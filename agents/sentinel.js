// AuditFleet agent: Sentinel — security specialist.
// Owns: secrets, injection sinks, dangerous execution, weak crypto, TLS.
// Input: per-file analysis outputs. Output: findings with agent attribution.

const OWN_RULES = new Set([
  'aws-access-key', 'github-token', 'private-key', 'jwt-token', 'assigned-secret',
  'slack-token', 'stripe-key', 'db-url-password',
  'js-eval', 'js-function-ctor', 'js-timer-string', 'js-doc-write', 'js-inner-html',
  'js-sql-concat',
  'py-eval', 'py-exec', 'py-os-system', 'py-shell-true', 'py-pickle', 'py-weak-hash',
  'py-verify-false', 'py-sql-format',
]);

export const AGENT = { id: 'sentinel', name: 'Sentinel', role: 'Security', color: '#e5484d' };

/** @param {Array<{name:string,language:string,analysis:{generic?:object,js?:object,py?:object}}>} files */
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
    stats: { filesScanned: files.length, critical: findings.filter((f) => f.severity === 'critical').length },
    notes: findings.length === 0
      ? 'No security issues detected in the scanned files.'
      : `${findings.length} security finding(s), ${findings.filter((f) => f.severity === 'critical').length} critical.`,
  };
}
