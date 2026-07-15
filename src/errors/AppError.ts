/**
 * CUSTOM ERROR CLASS HIERARCHY
 *
 * Failure mode addressed: "an error is just a string".
 * Cost of not handling it: every catch block does substring matching on
 * `err.message`, retry logic can't tell a 404 from a network blip, and the
 * UI shows the same useless "Something went wrong" for everything.
 *
 * A typed hierarchy makes errors SELF-DESCRIBING:
 *
 *   AppError                 (base: everything we deliberately throw)
 *   ├── NetworkError         (request never completed — no status code exists)
 *   ├── TimeoutError         (WE gave up waiting — server state unknown!)
 *   ├── ParseError           (2xx received, but the body wasn't valid JSON)
 *   └── HttpError            (server answered with 4xx/5xx)
 *       ├── ValidationError  (400 / 422 — the request content is wrong)
 *       ├── UnauthorizedError(401 — who are you? → re-authenticate)
 *       ├── ForbiddenError   (403 — I know who you are, and no)
 *       ├── NotFoundError    (404 — resource doesn't exist)
 *       ├── ConflictError    (409 — state clash, e.g. stale optimistic update)
 *       ├── RateLimitError   (429 — slow down; carries retryAfterMs)
 *       └── ServerError      (5xx — their fault; retry with backoff)
 *
 * With this, control flow becomes `instanceof` routing instead of string
 * sniffing, and each class carries exactly the metadata its handlers need
 * (status, endpoint, retryAfterMs...). This composes with earlier labs:
 * the service layer throws these, React Query's `retry` predicate and the
 * ErrorBoundary fallbacks both branch on them.
 */

export type ErrorSeverity = 'info' | 'warning' | 'error' | 'critical';

export abstract class AppError extends Error {
  /** Machine-friendly discriminator, useful for logging/fingerprinting. */
  abstract readonly kind: string;
  /** Should a generic retry engine even consider retrying this? */
  abstract readonly retryable: boolean;
  /** Whose fault is it? Drives messaging and alerting. */
  abstract readonly blame: 'client' | 'server' | 'network' | 'unknown';

  readonly endpoint?: string;
  readonly timestamp = Date.now();

  constructor(message: string, options?: { endpoint?: string; cause?: unknown }) {
    // `cause` preserves the original low-level error for debugging without
    // leaking it to users. Standard since ES2022.
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = new.target.name; // so err.name === 'RateLimitError', not 'Error'
    this.endpoint = options?.endpoint;
  }
}

/** The request never completed: DNS failure, connection refused, CORS, offline. */
export class NetworkError extends AppError {
  readonly kind = 'network';
  readonly retryable = true; // often transient — but check navigator.onLine first
  readonly blame = 'network' as const;
}

/**
 * WE aborted because the server took too long. Subtle but important:
 * a timeout does NOT mean the operation failed — the server may have
 * processed it. Retrying non-idempotent mutations after a timeout can
 * double-charge a card. That's what idempotency keys are for.
 */
export class TimeoutError extends AppError {
  readonly kind = 'timeout';
  readonly retryable = true;
  readonly blame = 'unknown' as const;
  constructor(public readonly timeoutMs: number, options?: { endpoint?: string }) {
    super(`Request exceeded ${timeoutMs}ms deadline`, options);
  }
}

/** Got a 2xx, but the body wasn't the JSON we were promised. */
export class ParseError extends AppError {
  readonly kind = 'parse';
  readonly retryable = false; // the server will send the same garbage again
  readonly blame = 'server' as const;
}

/** Base for anything with an HTTP status code. */
export class HttpError extends AppError {
  readonly kind: string = 'http';
  readonly retryable: boolean;
  readonly blame: 'client' | 'server';

  constructor(
    public readonly status: number,
    message: string,
    options?: { endpoint?: string; body?: unknown },
  ) {
    super(message, options);
    this.body = options?.body;
    this.blame = status >= 500 ? 'server' : 'client';
    // GOLDEN RULE: never auto-retry 4xx. The request is wrong; sending the
    // identical bytes again cannot fix it. (429 overrides this below.)
    this.retryable = status >= 500;
  }

  /** Parsed error body, if the server sent one (validation details etc.). */
  readonly body?: unknown;
}

/** 400 / 422 — the payload failed validation. Fix the input, don't retry. */
export class ValidationError extends HttpError {
  override readonly kind = 'validation';
  /** field → message, extracted from the response body when available. */
  readonly fieldErrors: Record<string, string>;
  constructor(status: number, message: string, options?: { endpoint?: string; body?: unknown; fieldErrors?: Record<string, string> }) {
    super(status, message, options);
    this.fieldErrors = options?.fieldErrors ?? {};
  }
}

/** 401 — credentials missing/expired. Recovery = re-authenticate, not retry. */
export class UnauthorizedError extends HttpError {
  override readonly kind = 'unauthorized';
}

/** 403 — authenticated but not allowed. Retrying is pointless AND suspicious. */
export class ForbiddenError extends HttpError {
  override readonly kind = 'forbidden';
}

/** 404 — the resource isn't there. Show an empty/notfound state, never retry. */
export class NotFoundError extends HttpError {
  override readonly kind = 'not-found';
}

/** 409 — version/state conflict. Recovery = refetch fresh state and re-apply. */
export class ConflictError extends HttpError {
  override readonly kind = 'conflict';
}

/**
 * 429 — THE exception to "never retry 4xx". The request is fine, the timing
 * is not. Honor Retry-After; if absent, back off exponentially.
 */
export class RateLimitError extends HttpError {
  override readonly kind = 'rate-limit';
  override readonly retryable = true;
  constructor(
    message: string,
    public readonly retryAfterMs: number | undefined,
    options?: { endpoint?: string; body?: unknown },
  ) {
    super(429, message, options);
  }
}

/** 5xx — their machine broke. Transient more often than not → backoff retry. */
export class ServerError extends HttpError {
  override readonly kind = 'server';
}
