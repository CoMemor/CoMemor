/** Parses an integer query value and clamps it to [min, max]; falls back if missing or invalid. */
export function clampInt(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (raw === undefined) return fallback;
  const trimmed = raw.trim();
  if (!/^-?\d+$/.test(trimmed)) return fallback; // rejects "25abc", "1e3", "2.5"
  const n = Number(trimmed);
  if (!Number.isSafeInteger(n)) return fallback;
  return Math.min(Math.max(n, min), max);
}

const ALLOWED_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '[::1]']);

/**
 * Accepts only loopback Host headers. Rejecting every other hostname blocks DNS rebinding,
 * where a hostile web page makes the browser reach the local bridge under its own domain.
 */
export function isAllowedHost(hostHeader: string | undefined): boolean {
  if (!hostHeader) return false;
  const hostname = hostHeader.startsWith('[')
    ? hostHeader.slice(0, hostHeader.indexOf(']') + 1)
    : (hostHeader.split(':')[0] ?? '');
  return ALLOWED_HOSTNAMES.has(hostname.toLowerCase());
}
