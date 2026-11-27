// Calls to the AI-Web server, which forwards them to AI-Infra and AI-App.

const BASE = '/aiweb/api';
const CHANGING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** ApiError carries the HTTP status and the message to show. */
export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/**
 * call sends one request and returns {data, headers}. data is parsed JSON, or text.
 * opts: {query, body (JSON), form (FormData), headers}
 */
export async function call(method, path, opts = {}) {
  const url = new URL(BASE + path, location.origin);
  for (const [k, v] of Object.entries(opts.query || {})) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, v);
  }
  const headers = { Accept: 'application/json', ...(opts.headers || {}) };
  if (CHANGING.has(method)) headers['X-AIWeb-Request'] = '1';
  let body;
  if (opts.form) body = opts.form;
  else if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.body);
  }

  let resp;
  try {
    resp = await fetch(url, { method, headers, body, credentials: 'same-origin' });
  } catch {
    throw new ApiError(0, 'AI-Web 서버에 연결하지 못했습니다');
  }
  const text = await resp.text();
  let data = text;
  if ((resp.headers.get('Content-Type') || '').includes('json') && text) {
    try { data = JSON.parse(text); } catch { /* keep text */ }
  }
  if (!resp.ok) {
    const msg = data && typeof data === 'object' && data.message ? data.message : (resp.statusText || 'Request failed');
    throw new ApiError(resp.status, msg);
  }
  return { data, headers: resp.headers };
}

export const infra = (method, path, opts) => call(method, '/infra' + path, opts);
export const aiapp = (method, path, opts) => call(method, '/aiapp' + path, opts);
export const enc = encodeURIComponent;
