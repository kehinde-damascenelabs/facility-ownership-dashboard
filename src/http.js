// One place for outbound requests: a timeout on every call, and automatic
// retries for reads only. A write is never repeated automatically, because a
// write whose answer was lost may already have happened.
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class HttpError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

export async function request(url, { method = 'GET', headers = {}, body, timeoutMs = 15000, retries = 2, fetchImpl = fetch } = {}) {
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
      const error = new HttpError(`${method} ${new URL(url).pathname} answered ${res.status}: ${text.slice(0, 200)}`, res.status);
      // 4xx answers will not improve on a retry, except "too many requests".
      if (res.status < 500 && res.status !== 429) throw Object.assign(error, { final: true });
      lastError = error;
    } catch (error) {
      if (error.final) throw error;
      // Name the request and the cause. The host is left out so a log line or
      // the dashboard header never shows a private address.
      lastError = error.name === 'TimeoutError' ? new Error(`${method} ${new URL(url).pathname} timed out after ${timeoutMs} ms`)
        : error instanceof HttpError ? error
          : new Error(`${method} ${new URL(url).pathname} could not be reached (${error.cause?.code ?? error.cause?.errors?.[0]?.code ?? error.message})`);
    }
    if (attempt < attempts) await sleep(400 * attempt);
  }
  throw lastError;
}
