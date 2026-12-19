// AuditFleet — GitHub source (public repos, no auth, no key).
// Fetches a public repo's file tree via the GitHub REST API and downloads
// raw file contents. Rate limit without auth: 60 requests/hour — the fetcher
// caps files and bytes, and surfaces rate-limit errors honestly.

const MAX_FILES = 20;
const MAX_BYTES = 200 * 1024;
const ALLOWED_EXTS = ['js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'py'];
const SKIP_DIRS = ['node_modules', '.git', 'dist', 'build', 'vendor', '__pycache__', '.next', 'coverage'];

export function parseRepoUrl(url) {
  const m = String(url).trim().match(/github\.com\/([^/]+)\/([^/]+?)(?:\.git)?(?:\/.*)?$/i);
  if (!m) return null;
  return { owner: m[1], repo: m[2] };
}

/**
 * Fetch up to MAX_FILES source files from a public GitHub repo.
 * @param {string} repoUrl
 * @param {(msg: string) => void} [onProgress]
 * @returns {Promise<{ files: Array<{name:string, code:string}>, skipped: number, truncated: boolean }>}
 */
export async function fetchRepoFiles(repoUrl, onProgress) {
  const parsed = parseRepoUrl(repoUrl);
  if (!parsed) throw new Error('Not a GitHub repo URL (expected github.com/<owner>/<repo>).');
  const { owner, repo } = parsed;
  const log = (m) => { if (typeof onProgress === 'function') onProgress(m); };

  log(`Resolving ${owner}/${repo}…`);
  const repoRes = await fetch(`https://api.github.com/repos/${owner}/${repo}`);
  if (repoRes.status === 404) throw new Error('Repo not found — check the owner/name, or it may be private.');
  if (repoRes.status === 403) {
    const remaining = repoRes.headers.get('x-ratelimit-remaining');
    throw new Error(remaining === '0'
      ? 'GitHub API rate limit reached (60/hr without a key). Try again later or paste the code instead.'
      : 'GitHub API refused the request (403).');
  }
  if (!repoRes.ok) throw new Error(`GitHub API error: HTTP ${repoRes.status}.`);
  const repoJson = await repoRes.json();
  const branch = repoJson.default_branch || 'main';

  log(`Listing tree on ${branch}…`);
  const treeRes = await fetch(`https://api.github.com/repos/${owner}/${repo}/git/trees/${branch}?recursive=1`);
  if (!treeRes.ok) throw new Error(`Could not list the repo tree (HTTP ${treeRes.status}).`);
  const tree = await treeRes.json();
  const candidates = (tree.tree || [])
    .filter((e) => e.type === 'blob')
    .filter((e) => ALLOWED_EXTS.includes((e.path.split('.').pop() || '').toLowerCase()))
    .filter((e) => !SKIP_DIRS.some((d) => e.path.split('/').includes(d)))
    .filter((e) => (e.size || 0) < 50 * 1024)
    .slice(0, MAX_FILES);

  if (candidates.length === 0) throw new Error('No .js/.ts/.py source files found in this repo.');

  const files = [];
  let bytes = 0;
  let truncated = false;
  for (const c of candidates) {
    if (bytes >= MAX_BYTES) { truncated = true; break; }
    log(`Downloading ${c.path}…`);
    const raw = await fetch(`https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${c.path}`);
    if (!raw.ok) continue;
    const code = await raw.text();
    bytes += new Blob([code]).size;
    files.push({ name: c.path, code });
  }
  return { files, skipped: (tree.tree || []).length - candidates.length, truncated };
}
