/**
 * The AGE HTTP API is unauthenticated by design (it is the local host for the
 * Electron renderer), so the only thing keeping a random web page from driving
 * it is CORS. A wildcard `Access-Control-Allow-Origin: *` therefore effectively
 * cancelled the browser sandbox; every route now answers only loopback origins.
 */
export function isLoopbackOrigin(origin: string): boolean {
  try {
    const { hostname } = new URL(origin);
    const host = hostname.toLowerCase();
    return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
  } catch {
    return false;
  }
}

/** Apply loopback-only CORS headers; returns false when the request must be rejected. */
export function applyLoopbackCors(
  origin: string | undefined,
  setHeader: (name: string, value: string) => void,
): boolean {
  // `Origin` is absent for the Electron IPC proxy and for same-origin requests.
  if (typeof origin !== 'string' || origin.length === 0) return true;
  if (!isLoopbackOrigin(origin)) return false;
  setHeader('Access-Control-Allow-Origin', origin);
  setHeader('Vary', 'Origin');
  setHeader('Access-Control-Allow-Headers', 'Content-Type');
  setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
  return true;
}
