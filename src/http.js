'use strict';

// The only outbound request helper in the project. It can only send GET.
const TIMEOUT_MS = 15000;
const ATTEMPTS = 3;

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function get(url, { headers = {}, fetchImpl = fetch, retryDelayMs = 500 } = {}) {
  let failure;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    try {
      const response = await fetchImpl(url, { method: 'GET', headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (response.ok) return await response.text();
      failure = new Error(`HTTP ${response.status}`);
      // A bad token or missing page will not fix itself, so do not retry it.
      if (response.status < 500 && response.status !== 429) break;
    } catch (error) {
      failure = new Error(error.name === 'TimeoutError' ? 'timed out' : 'network error');
    }
    if (attempt < ATTEMPTS) await wait(retryDelayMs * attempt);
  }
  throw new Error(`GET ${new URL(url).pathname} failed: ${failure.message}`);
}

module.exports = { get };
