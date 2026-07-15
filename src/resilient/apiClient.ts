/**
 * THE RESILIENT API CLIENT — where every pattern composes.
 *
 * Layering, outside-in (each layer only exists because of a specific
 * failure mode the inner layers can't handle):
 *
 *   CircuitBreaker            → sustained outages: fail fast, protect server
 *     └── retryWithBackoff    → transient failures: heal invisibly
 *           └── timeout       → hung requests: impose a deadline (fetch has none)
 *                 └── chaosFetch (the network)
 *                       └── handleResponse → classify status → typed errors
 *
 * Order matters:
 *  • Breaker OUTSIDE retries — when the circuit is open there is nothing to
 *    retry; an open circuit failing "fast" through 3 backoff retries would
 *    take seconds instead of ~0ms.
 *  • Timeout INSIDE each retry attempt — each attempt gets its own deadline,
 *    not one shared budget that the first hung attempt eats entirely.
 *
 * This composes with the earlier labs: this file IS the service layer; if
 * you use React Query, `queryFn` calls this and `retry: false` (we already
 * retry here), and AbortController signals thread straight through.
 */

import { chaosFetch } from '../chaos-api/chaosFetch';
import { NetworkError, TimeoutError } from '../errors/AppError';
import { handleResponse } from '../errors/handleResponse';
import { retryWithBackoff, type RetryOptions } from '../retry/retryWithBackoff';
import { getBreaker } from '../circuit-breaker/breakerRegistry';
import { CircuitOpenError } from '../circuit-breaker/CircuitBreaker';
import { observability } from '../observability/errorLog';

export interface ApiClientOptions {
  timeoutMs?: number;
  retry?: Omit<RetryOptions, 'signal'>;
  /** Skip the circuit breaker (used by demos that show retries in isolation). */
  useBreaker?: boolean;
  signal?: AbortSignal;
  method?: string;
}

/**
 * One attempt: fetch with a deadline, normalize low-level failures into
 * typed errors, classify the HTTP status.
 */
async function attemptOnce<T>(endpoint: string, options: ApiClientOptions): Promise<T> {
  const { timeoutMs = 5000, signal, method } = options;

  // fetch has NO timeout. AbortController imposes one; we also chain the
  // caller's signal so unmount-cancellation (previous lab) still works.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onCallerAbort = () => controller.abort();
  signal?.addEventListener('abort', onCallerAbort, { once: true });

  let response: Response;
  try {
    response = await chaosFetch(endpoint, { method, signal: controller.signal });
  } catch (error) {
    // Normalize the transport's untyped failures into our hierarchy.
    if (error instanceof DOMException && error.name === 'AbortError') {
      if (signal?.aborted) throw error; // genuine cancellation — propagate as-is
      throw new TimeoutError(timeoutMs, { endpoint }); // OUR deadline fired
    }
    if (error instanceof TypeError) {
      // The only thing fetch itself throws for request failures.
      throw new NetworkError('Could not reach the server', { endpoint, cause: error });
    }
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onCallerAbort);
  }

  return handleResponse<T>(response, endpoint);
}

/** GET through the full resilience stack. */
export async function apiGet<T>(endpoint: string, options: ApiClientOptions = {}): Promise<T> {
  const { useBreaker = true, retry, signal } = options;
  observability.addBreadcrumb('http', `GET ${endpoint}`);

  const withRetries = () =>
    retryWithBackoff(() => attemptOnce<T>(endpoint, options), {
      maxAttempts: 3,
      baseDelayMs: 1000,
      ...retry,
      signal,
    });

  try {
    const result = useBreaker ? await getBreaker(endpoint).execute(withRetries) : await withRetries();
    return result;
  } catch (error) {
    // Central capture: every failed request is observable, whether or not
    // the UI decides to show it. CircuitOpenError is excluded — it's the
    // breaker WORKING, not a new incident.
    if (!(error instanceof CircuitOpenError) && !(error instanceof DOMException)) {
      observability.captureError(error);
    }
    throw error;
  }
}

/** Mutation through the same stack (no retries by default — see TimeoutError). */
export async function apiPost<T>(endpoint: string, options: ApiClientOptions = {}): Promise<T> {
  observability.addBreadcrumb('http', `POST ${endpoint}`);
  try {
    // Writes default to a single attempt: blindly retrying a timed-out
    // non-idempotent POST can apply it twice. Opt in via options.retry.
    return await retryWithBackoff(
      () => attemptOnce<T>(endpoint, { ...options, method: 'POST' }),
      { maxAttempts: 1, ...options.retry, signal: options.signal },
    );
  } catch (error) {
    if (!(error instanceof DOMException)) observability.captureError(error);
    throw error;
  }
}
