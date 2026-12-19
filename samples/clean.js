/**
 * Sample: clean utility module (for the AuditFleet demo).
 * Should earn an A — no findings expected.
 */

const MAX_RETRIES = 3;

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function fetchWithRetry(url, retries = MAX_RETRIES) {
  return fetch(url).catch((err) => {
    if (retries <= 0) throw err;
    return fetchWithRetry(url, retries - 1);
  });
}

function summarize(items) {
  const total = items.reduce((sum, item) => sum + item.value, 0);
  return { count: items.length, total, average: items.length ? total / items.length : 0 };
}

export { clamp, fetchWithRetry, summarize };
