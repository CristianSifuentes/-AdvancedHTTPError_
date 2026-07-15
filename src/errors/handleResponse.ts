/**
 * handleResponse — the single choke point that fixes fetch's biggest gotcha.
 *
 * Failure mode addressed: `fetch` resolves successfully on 4xx/5xx, so naive
 * code treats an error page as data.
 * Cost of not handling it: `.catch()` never fires, components render
 * `undefined.value`, and the crash appears in a component far from the
 * request that caused it — brutal to debug.
 *
 * This wrapper inspects `response.ok` (true only for 200–299) and converts
 * every failure into exactly one typed error from our hierarchy. After this
 * point, ONE catch block downstream can route on `instanceof`.
 *
 * (Axios does this classification for you — its interceptors reject on
 * non-2xx. With fetch, YOU are the interceptor. Same idea, ~40 lines.)
 */

import {
  ConflictError,
  ForbiddenError,
  HttpError,
  NotFoundError,
  ParseError,
  RateLimitError,
  ServerError,
  UnauthorizedError,
  ValidationError,
} from './AppError';

/** Parse the Retry-After header: either seconds or an HTTP date. */
export function parseRetryAfter(response: Response): number | undefined {
  const header = response.headers.get('Retry-After');
  if (!header) return undefined;
  const seconds = Number(header);
  if (!Number.isNaN(seconds)) return seconds * 1000;
  const date = Date.parse(header);
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());
}

export async function handleResponse<T>(response: Response, endpoint: string): Promise<T> {
  if (!response.ok) {
    // Try to salvage the error body — good APIs put useful detail there.
    // But never TRUST it to exist or be valid JSON: this is best-effort.
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      body = undefined;
    }
    const message =
      (typeof body === 'object' && body !== null && 'message' in body
        ? String((body as { message: unknown }).message)
        : `HTTP ${response.status} on ${endpoint}`);

    switch (response.status) {
      case 400:
      case 422:
        throw new ValidationError(response.status, message, {
          endpoint,
          body,
          fieldErrors: extractFieldErrors(body),
        });
      case 401:
        throw new UnauthorizedError(response.status, message, { endpoint, body });
      case 403:
        throw new ForbiddenError(response.status, message, { endpoint, body });
      case 404:
        throw new NotFoundError(response.status, message, { endpoint, body });
      case 409:
        throw new ConflictError(response.status, message, { endpoint, body });
      case 429:
        throw new RateLimitError(message, parseRetryAfter(response), { endpoint, body });
      default:
        if (response.status >= 500) {
          throw new ServerError(response.status, message, { endpoint, body });
        }
        // Unmapped 4xx (410, 418...) — still typed, still non-retryable.
        throw new HttpError(response.status, message, { endpoint, body });
    }
  }

  // response.ok does NOT guarantee a parseable body. A 200 with truncated
  // JSON (bad proxy, gzip bug, HTML error page with a 200) throws here.
  try {
    return (await response.json()) as T;
  } catch (cause) {
    throw new ParseError(`Response from ${endpoint} was not valid JSON`, { endpoint, cause });
  }
}

function extractFieldErrors(body: unknown): Record<string, string> {
  if (typeof body === 'object' && body !== null && 'fieldErrors' in body) {
    const fe = (body as { fieldErrors: unknown }).fieldErrors;
    if (typeof fe === 'object' && fe !== null) {
      return Object.fromEntries(
        Object.entries(fe as Record<string, unknown>).map(([k, v]) => [k, String(v)]),
      );
    }
  }
  return {};
}
