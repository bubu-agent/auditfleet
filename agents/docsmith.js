// AuditFleet agent: DocSmith — readability & maintainability specialist.
// Owns: docstrings, TODO/FIXME markers, long lines, unused imports, missing returns.

const OWN_RULES = new Set([
  'todo', 'fixme', 'hack', 'xxx', 'long-line',
  'py-no-docstring', 'py-no-return', 'py-unused-import',
]);

export const AGENT = { id: 'docsmith', name: 'DocSmith', role: 'Readability', color: '#46a758' };

/** @param {Array} files */
export async function run(files) {
  const findings = [];
  for (const f of files) {
    const pool = [
      ...(f.analysis.generic?.findings || []),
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
      ? 'Code reads clean — no maintainability notes.'
      : `${findings.length} readability/maintainability note(s).`,
  };
}
