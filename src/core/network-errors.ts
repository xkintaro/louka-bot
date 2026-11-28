const networkCodes = new Set([
  'ECONNRESET', 'ETIMEDOUT', 'ECONNREFUSED', 'EAI_AGAIN', 'ENOTFOUND', 'ENETUNREACH', 'EHOSTUNREACH',
  'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT',
]);

/** Recognize transport failures without inspecting or logging request payloads. */
export function isTransientNetworkError(error: unknown, depth = 0): boolean {
  if (!error || typeof error !== 'object' || depth > 3) return false;
  const status = 'status' in error ? Number(error.status) : 0;
  const code = 'code' in error ? String(error.code) : '';
  const name = 'name' in error ? String(error.name) : '';
  if (status >= 400 && status < 500 && status !== 429) return false;
  return name === 'AbortError' || name === 'TimeoutError' || status === 429 || (status >= 500 && status <= 599)
    || networkCodes.has(code)
    || ('cause' in error && isTransientNetworkError(error.cause, depth + 1))
    || (error instanceof AggregateError && error.errors.some(cause => isTransientNetworkError(cause, depth + 1)));
}
