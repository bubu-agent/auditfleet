// AuditFleet — generic analyzers (language-agnostic, line-based).
// Runs on any text file: secrets, TODOs, long lines, suspicious literals.
// Pure functions, no DOM, no network. ES module — works in browser and Node.

export const SECRET_PATTERNS = [
  { id: 'aws-access-key', re: /\bAKIA[0-9A-Z]{16}\b/, title: 'AWS access key in source', severity: 'critical',
    suggestion: 'Move the key to environment variables or a secrets manager and rotate it immediately.' },
  { id: 'github-token', re: /\b(ghp_|gho_|ghu_|ghs_|ghr_|github_pat_)[A-Za-z0-9_]{20,}\b/, title: 'GitHub token in source', severity: 'critical',
    suggestion: 'Revoke the token, move it to an environment variable, and never commit tokens.' },
  { id: 'private-key', re: /-----BEGIN (RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/, title: 'Private key in source', severity: 'critical',
    suggestion: 'Remove the key from the repo, rotate it, and store it in a secrets manager.' },
  { id: 'jwt-token', re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/, title: 'JWT in source', severity: 'high',
    suggestion: 'Tokens do not belong in source code — issue them at runtime instead.' },
  { id: 'assigned-secret', re: /(api[_-]?key|apikey|secret|passwd|password|auth[_-]?token)\s*[:=]\s*['"][^'"]{8,}['"]/i, title: 'Hardcoded credential', severity: 'high',
    suggestion: 'Read credentials from environment variables or a secrets store.' },
  { id: 'slack-token', re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/, title: 'Slack token in source', severity: 'critical',
    suggestion: 'Revoke the token and move it to environment variables.' },
  { id: 'stripe-key', re: /\b(sk_live|rk_live|pk_live)_[A-Za-z0-9]{16,}\b/, title: 'Stripe live key in source', severity: 'critical',
    suggestion: 'Revoke the key, use test keys in code, and keep live keys in a secrets manager.' },
  { id: 'db-url-password', re: /\b(postgres|mysql|mongodb(\+srv)?|redis):\/\/[^:\s]+:[^@\s]+@/i, title: 'Database URL with embedded password', severity: 'high',
    suggestion: 'Build the connection string from environment variables at runtime.' },
];

export const MARKER_PATTERNS = [
  { id: 'todo', re: /\bTODO\b[:\s]/, title: 'TODO marker', severity: 'info', suggestion: 'Track it as an issue or remove it if done.' },
  { id: 'fixme', re: /\bFIXME\b[:\s]/, title: 'FIXME marker', severity: 'low', suggestion: 'Fix it or track it as an issue — FIXMEs tend to become bugs.' },
  { id: 'hack', re: /\bHACK\b[:\s]/, title: 'HACK marker', severity: 'low', suggestion: 'Document why the workaround exists and what would replace it.' },
  { id: 'xxx', re: /\bXXX\b[:\s]/, title: 'XXX marker', severity: 'low', suggestion: 'Resolve or track the flagged problem.' },
];

/**
 * Analyze raw text lines. Returns { findings, stats }.
 * @param {string} code
 * @param {string} fileName
 */
export function analyzeGeneric(code, fileName) {
  const findings = [];
  const lines = code.split('\n');
  const seenSecrets = new Set();
  let longLines = 0;

  lines.forEach((line, idx) => {
    const lineNo = idx + 1;
    for (const p of SECRET_PATTERNS) {
      if (p.re.test(line)) {
        const key = p.id + ':' + lineNo;
        if (!seenSecrets.has(key)) {
          seenSecrets.add(key);
          findings.push({
            rule: p.id, severity: p.severity, title: p.title, file: fileName, line: lineNo,
            detail: `Matched pattern for ${p.id} on line ${lineNo}.`,
            suggestion: p.suggestion, confidence: 'high',
          });
        }
      }
    }
    for (const p of MARKER_PATTERNS) {
      if (p.re.test(line)) {
        findings.push({
          rule: p.id, severity: p.severity, title: p.title, file: fileName, line: lineNo,
          detail: line.trim().slice(0, 120), suggestion: p.suggestion, confidence: 'high',
        });
      }
    }
    if (line.length > 120) {
      longLines++;
      if (longLines <= 5) {
        findings.push({
          rule: 'long-line', severity: 'info', title: `Very long line (${line.length} chars)`, file: fileName, line: lineNo,
          detail: 'Lines over 120 characters hurt readability and review.', suggestion: 'Break the line up.', confidence: 'high',
        });
      }
    }
  });

  return { findings, stats: { lines: lines.length, longLines } };
}
