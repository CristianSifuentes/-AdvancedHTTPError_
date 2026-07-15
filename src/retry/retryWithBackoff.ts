/**
 * RETRY ENGINE — exponential backoff + jitter + retry budget.
 *
 * Failure mode addressed: transient failures (blips, rolling deploys, brief
 * overload) surfacing to users as hard errors.
 * Cost of not handling it: users see errors for problems that would have
 * healed themselves 800ms later.
 * Cost of handling it WRONG (retrying everything, instantly, forever):
 * you DDoS your own recovering backend and turn a 30s outage into a 30min one.
 *
 * The three ideas:
 *
 * 1. EXPONENTIAL BACKOFF — wait 1s, 2s, 4s, 8s... Each failure is evidence
 *    the service needs breathing room; give it exponentially more.
 *
 * 2. JITTER — randomize each delay (here: "full jitter", delay = random(0, base)).
 *    Without it, every client that failed at t=0 retries at exactly t=1s,
 *    t=3s, t=7s — synchronized stampedes called the THUNDERING HERD, which
 *    re-kill the server precisely as it gets back up. Randomness spreads the
 *    load. (AWS's architecture blog made "exponential backoff and jitter"
 *    famous — full jitter won their simulations.)
 *
 * 3. RETRY BUDGET — a hard cap on attempts (and therefore total added
 *    latency). Retries multiply traffic: at 3 retries per hop across 3
 *    service hops you can amplify one user click into 27 backend calls.
 *
 * WHAT NOT TO RETRY: any 4xx except 429. The request itself is wrong;
 * identical bytes will fail identically. Our error hierarchy encodes this
 * in `error.retryable`, so this engine needs zero status-code knowledge.
 */

import { AppError, RateLimitError } from '../errors/AppError';

export interface RetryEvent {
  attempt: number;          // 1-based
  phase: 'attempt' | 'success' | 'failure' | 'waiting' | 'giving-up' | 'not-retryable';
  error?: unknown;
  delayMs?: number;
}

export interface RetryOptions {
  /** Total attempts allowed, including the first one. Default 3. */
  maxAttempts?: number;
  /** First backoff delay. Default 1000ms. */
  baseDelayMs?: number;
  /** Ceiling for any single delay. Default 10s. */
  maxDelayMs?: number;
  /** Full jitter on/off — off only exists for the visualizer. Default true. */
  jitter?: boolean;
  /** Timeline hook for the visualizer / logs. */
  onEvent?: (event: RetryEvent) => void;
  signal?: AbortSignal;
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const id = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(id);
        reject(new DOMException('Aborted', 'AbortError'));
      },
      { once: true },
    );
  });

export async function retryWithBackoff<T>(
  fn: () => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  const {
    maxAttempts = 3,
    baseDelayMs = 1000,
    maxDelayMs = 10_000,
    jitter = true,
    onEvent,
    signal,
  } = options;

  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    onEvent?.({ attempt, phase: 'attempt' });
    try {
      const result = await fn();
      onEvent?.({ attempt, phase: 'success' });
      return result;
    } catch (error) {
      lastError = error;
      onEvent?.({ attempt, phase: 'failure', error });

      // Aborts are user intent, not failures — never swallow them in retries.
      if (error instanceof DOMException && error.name === 'AbortError') throw error;

      // instanceof routing: the error itself says whether retrying makes sense.
      if (error instanceof AppError && !error.retryable) {
        onEvent?.({ attempt, phase: 'not-retryable', error });
        throw error;
      }

      if (attempt === maxAttempts) {
        onEvent?.({ attempt, phase: 'giving-up', error });
        throw error;
      }

      // Delay policy, in priority order:
      // 1. Server said when → obey Retry-After (it knows its own load).
      // 2. Else exponential: base * 2^(attempt-1), capped.
      // 3. Jitter: pick uniformly in [0, delay] — "full jitter".
      let delayMs: number;
      if (error instanceof RateLimitError && error.retryAfterMs !== undefined) {
        delayMs = error.retryAfterMs;
      } else {
        const exponential = Math.min(baseDelayMs * 2 ** (attempt - 1), maxDelayMs);
        delayMs = jitter ? Math.round(Math.random() * exponential) : exponential;
      }

      onEvent?.({ attempt, phase: 'waiting', delayMs, error });
      await sleep(delayMs, signal);
    }
  }

  /* istanbul ignore next -- loop always returns or throws */
  throw lastError;
}
