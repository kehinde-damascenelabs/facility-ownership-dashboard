// One place for outbound requests: a timeout on every call, and automatic
// retries for reads only. A write is never repeated automatically, because a
// write whose answer was lost may already have happened.
//
// Error text from here ends up in the run log, the decision history and the
// dashboard. So it is built only from the request method, the path and a short
// code. The host is left out, and the raw error text of the network library is
// never passed on, because it can quote the address or a header value.
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class HttpError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

// A short, safe reason for a request that got no answer.
function reasonFor(error) {
  const code = error?.cause?.code ?? error?.cause?.errors?.[0]?.code ?? error?.code;
  if (typeof code === 'string' && /^[A-Z][A-Z0-9_]{2,40}$/.test(code)) return code;
  if (error?.cause?.message === 'bad port') return 'the port is not one a web address may use';
  if (error instanceof TypeError && !error.cause) return 'the address or a request header is not valid; check the settings';
  return 'no connection';
}

export async function request(url, { method = 'GET', headers = {}, body, timeoutMs = 15000, retries = 2, fetchImpl = fetch, secrets = [] } = {}) {
  let target;
  try {
    target = new URL(url);
  } catch {
    throw new Error(`${method} request not sent: the configured address is not a valid web address.`);
  }
  // What the other side says is shown, with the token and the host blanked out.
  // The host is hidden with and without its port, in any letter case. The
  // whole text is cleaned before it is shortened, so a value that straddles
  // the cut cannot survive in part.
  const hidden = [...secrets.filter(Boolean).map(String), target.host, target.hostname].filter((s) => s.length >= 4).sort((a, b) => b.length - a.length);
  const clean = (text) => hidden
    .reduce((out, secret) => out.replace(new RegExp(secret.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '[hidden]'), String(text ?? ''))
    .replace(/\s+/g, ' ').trim();

  const attempts = method === 'GET' ? retries + 1 : 1;
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const res = await fetchImpl(url, {
        method,
        headers: body === undefined ? headers : { 'Content-Type': 'application/json', ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const text = await res.text();
      if (res.ok) return { status: res.status, text };
      const error = new HttpError(`${method} ${target.pathname} answered ${res.status}: ${clean(text).slice(0, 200)}`, res.status);
      // 4xx answers will not improve on a retry, except "too many requests".
      if (res.status < 500 && res.status !== 429) throw Object.assign(error, { final: true });
      lastError = error;
    } catch (error) {
      if (error.final) throw error;
      lastError = error.name === 'TimeoutError' ? new Error(`${method} ${target.pathname} timed out after ${timeoutMs} ms`)
        : error instanceof HttpError ? error
          : new Error(`${method} ${target.pathname} could not be reached (${reasonFor(error)})`);
    }
    if (attempt < attempts) await sleep(400 * attempt);
  }
  throw lastError;
}
