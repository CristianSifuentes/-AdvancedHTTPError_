# ⚡ Error Handling Cheatsheet — copy-paste patterns

Minimal, dependency-free TypeScript versions of every pattern in the lab.
Full annotated implementations live in `src/`.

---

## 1. `handleResponse` wrapper for fetch

The one choke point that fixes "fetch doesn't throw on 4xx/5xx".

```ts
export async function handleResponse<T>(res: Response, endpoint: string): Promise<T> {
  if (!res.ok) {                       // ok === status 200–299
    let body: unknown;
    try { body = await res.json(); } catch { /* error bodies are best-effort */ }
    const msg = (body as any)?.message ?? `HTTP ${res.status} on ${endpoint}`;

    switch (res.status) {
      case 400:
      case 422: throw new ValidationError(res.status, msg, { endpoint, body });
      case 401: throw new UnauthorizedError(res.status, msg, { endpoint, body });
      case 403: throw new ForbiddenError(res.status, msg, { endpoint, body });
      case 404: throw new NotFoundError(res.status, msg, { endpoint, body });
      case 409: throw new ConflictError(res.status, msg, { endpoint, body });
      case 429: throw new RateLimitError(msg, parseRetryAfter(res), { endpoint, body });
      default:
        if (res.status >= 500) throw new ServerError(res.status, msg, { endpoint, body });
        throw new HttpError(res.status, msg, { endpoint, body });
    }
  }
  try {
    return await res.json() as T;      // a 200 can still have a garbage body
  } catch (cause) {
    throw new ParseError(`Invalid JSON from ${endpoint}`, { endpoint, cause });
  }
}

export function parseRetryAfter(res: Response): number | undefined {
  const h = res.headers.get('Retry-After');
  if (!h) return undefined;
  const secs = Number(h);
  if (!Number.isNaN(secs)) return secs * 1000;         // "Retry-After: 5"
  const date = Date.parse(h);                          // or an HTTP date
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());
}
```

And the fetch call itself — normalize transport failures + impose a deadline:

```ts
export async function apiFetch<T>(endpoint: string, timeoutMs = 5000, signal?: AbortSignal): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);  // fetch has NO timeout
  signal?.addEventListener('abort', () => ctrl.abort(), { once: true });
  try {
    const res = await fetch(endpoint, { signal: ctrl.signal });
    return await handleResponse<T>(res, endpoint);
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      if (signal?.aborted) throw err;                       // genuine cancellation
      throw new TimeoutError(timeoutMs, { endpoint });      // OUR deadline fired
    }
    if (err instanceof TypeError) {                         // fetch's only rejection
      throw new NetworkError('Could not reach the server', { endpoint, cause: err });
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
```

## 2. Error class hierarchy template

```ts
export abstract class AppError extends Error {
  abstract readonly kind: string;
  abstract readonly retryable: boolean;                 // the retry engine reads this
  abstract readonly blame: 'client' | 'server' | 'network' | 'unknown';
  readonly endpoint?: string;
  readonly timestamp = Date.now();
  constructor(message: string, opts?: { endpoint?: string; cause?: unknown }) {
    super(message, opts?.cause !== undefined ? { cause: opts.cause } : undefined);
    this.name = new.target.name;                        // err.name === subclass name
    this.endpoint = opts?.endpoint;
  }
}

export class NetworkError extends AppError {
  readonly kind = 'network'; readonly retryable = true; readonly blame = 'network' as const;
}
export class TimeoutError extends AppError {
  readonly kind = 'timeout'; readonly retryable = true; readonly blame = 'unknown' as const;
  constructor(public readonly timeoutMs: number, opts?: { endpoint?: string }) {
    super(`Exceeded ${timeoutMs}ms deadline`, opts);
  }
}
export class ParseError extends AppError {
  readonly kind = 'parse'; readonly retryable = false; readonly blame = 'server' as const;
}
export class HttpError extends AppError {
  readonly kind: string = 'http';
  readonly retryable: boolean;
  readonly blame: 'client' | 'server';
  constructor(public readonly status: number, message: string,
              opts?: { endpoint?: string; body?: unknown }) {
    super(message, opts);
    this.blame = status >= 500 ? 'server' : 'client';
    this.retryable = status >= 500;                     // GOLDEN RULE: never retry 4xx…
  }
}
export class ValidationError   extends HttpError { override readonly kind = 'validation'; }
export class UnauthorizedError extends HttpError { override readonly kind = 'unauthorized'; }
export class ForbiddenError    extends HttpError { override readonly kind = 'forbidden'; }
export class NotFoundError     extends HttpError { override readonly kind = 'not-found'; }
export class ConflictError     extends HttpError { override readonly kind = 'conflict'; }
export class RateLimitError    extends HttpError {  // …except 429
  override readonly kind = 'rate-limit';
  override readonly retryable = true;
  constructor(message: string, public readonly retryAfterMs?: number,
              opts?: { endpoint?: string; body?: unknown }) {
    super(429, message, opts);
  }
}
export class ServerError extends HttpError { override readonly kind = 'server'; }
```

`instanceof` routing (order: most specific first):

```ts
try { await api.save(draft); }
catch (err) {
  if (err instanceof RateLimitError)     return scheduleRetry(err.retryAfterMs ?? 3000);
  if (err instanceof UnauthorizedError)  return redirectToLogin();
  if (err instanceof ValidationError)    return showFieldErrors(err.fieldErrors);
  if (err instanceof ServerError)        return toastWithRetry(err);
  throw err;  // unknown → let the boundary / global handler report it
}
```

## 3. `retryWithBackoff` utility

```ts
export async function retryWithBackoff<T>(
  fn: () => Promise<T>,
  { maxAttempts = 3, baseDelayMs = 1000, maxDelayMs = 10_000, jitter = true } = {},
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err; // user intent
      if (err instanceof AppError && !err.retryable) throw err;   // 4xx: stop immediately
      if (attempt === maxAttempts) throw err;                     // retry budget spent

      let delay: number;
      if (err instanceof RateLimitError && err.retryAfterMs !== undefined) {
        delay = err.retryAfterMs;                                 // server knows best
      } else {
        const exp = Math.min(baseDelayMs * 2 ** (attempt - 1), maxDelayMs);
        delay = jitter ? Math.random() * exp : exp;               // full jitter
      }
      await new Promise((r) => setTimeout(r, delay));
    }
  }
}
```

## 4. Minimal circuit breaker

```ts
type State = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export class CircuitBreaker {
  private state: State = 'CLOSED';
  private failures = 0;
  private openedAt = 0;

  constructor(private threshold = 3, private cooldownMs = 8000) {}

  async execute<T>(fn: () => Promise<T>): Promise<T> {
    if (this.state === 'OPEN') {
      if (Date.now() - this.openedAt < this.cooldownMs) {
        throw new Error('Circuit open — failing fast');   // ~0ms, no network
      }
      this.state = 'HALF_OPEN';                            // cooldown over: allow 1 probe
    }
    try {
      const result = await fn();
      this.state = 'CLOSED';                               // probe/success heals
      this.failures = 0;
      return result;
    } catch (err) {
      if (this.state === 'HALF_OPEN' || ++this.failures >= this.threshold) {
        this.state = 'OPEN';                               // failed probe re-opens
        this.openedAt = Date.now();
      }
      throw err;
    }
  }
}

// Usage — one breaker PER ENDPOINT, breaker OUTSIDE, retries INSIDE:
const breaker = new CircuitBreaker();
const data = await breaker.execute(() => retryWithBackoff(() => apiFetch('/api/users')));
```

## 5. Reusable ErrorBoundary with reset

```tsx
import { Component, type ReactNode, type ErrorInfo } from 'react';

interface Props {
  children: ReactNode;
  fallback?: (error: Error, reset: () => void) => ReactNode;
  resetKeys?: unknown[];       // changing any key auto-resets the boundary
}

export class ErrorBoundary extends Component<Props, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) { return { error }; }

  componentDidCatch(error: Error, info: ErrorInfo) {
    reportToMonitoring(error, info.componentStack);   // a boundary firing is a BUG
  }

  componentDidUpdate(prev: Props) {
    if (this.state.error && this.props.resetKeys &&
        this.props.resetKeys.some((k, i) => !Object.is(k, prev.resetKeys?.[i]))) {
      this.reset();
    }
  }

  reset = () => this.setState({ error: null });   // re-mounts children, fresh state

  render() {
    if (this.state.error) {
      return this.props.fallback?.(this.state.error, this.reset) ?? (
        <div role="alert">
          <p>This section crashed — the rest of the page is fine.</p>
          <button onClick={this.reset}>Try again</button>
        </div>
      );
    }
    return this.props.children;
  }
}
```

The **bridge** for async errors (boundaries don't catch those):

```tsx
function Widget() {
  const [error, setError] = useState<Error | null>(null);
  if (error) throw error;              // re-thrown DURING RENDER → boundary catches it
  const load = () => api.get('/data').catch(setError);
  // ...
}
```

## 6. Error-to-message mapper structure

```ts
interface UserFacingError {
  title: string;
  message: string;                     // human words — NEVER err.message verbatim
  severity: 'info' | 'warning' | 'error' | 'critical';
  action: 'retry' | 'wait' | 'login' | 'fix-input' | 'refresh' | 'contact-support' | 'none';
  retryAfterMs?: number;
}

export function mapErrorToMessage(err: unknown): UserFacingError {
  if (err instanceof ValidationError)   return { title: 'Check your input',   message: 'Some fields need attention.',                severity: 'info',    action: 'fix-input' };
  if (err instanceof UnauthorizedError) return { title: 'Session expired',    message: 'Please sign in again.',                      severity: 'warning', action: 'login' };
  if (err instanceof RateLimitError)    return { title: 'Slow down a moment', message: 'Too many requests — retrying automatically.', severity: 'warning', action: 'wait', retryAfterMs: err.retryAfterMs };
  if (err instanceof ServerError)       return { title: 'Service hiccup',     message: 'Something broke on our side. Try again shortly.', severity: 'error', action: 'retry' };
  if (err instanceof NetworkError)      return { title: 'Connection problem', message: 'Check your internet connection.',            severity: 'error',   action: 'retry' };
  if (err instanceof TimeoutError)      return { title: 'Taking too long',    message: 'The server is slow to respond.',             severity: 'error',   action: 'retry' };
  // …other classes…
  return { title: 'Something went wrong', message: 'An unexpected error occurred. We’ve been notified.', severity: 'critical', action: 'contact-support' };
}
```

Presentation by scope: field-scoped → inline · action-scoped → toast + Retry · timing-scoped → countdown toast · section-scoped → full fallback.

---

## Decision table (pin this above your desk)

| You caught… | Retry? | Show the user… |
|---|---|---|
| `NetworkError` | backoff (if online) | "Connection problem" + retry |
| `TimeoutError` | backoff (reads only) | "Taking too long" + retry |
| `ValidationError` 400/422 | never | inline field errors |
| `UnauthorizedError` 401 | never | login redirect |
| `ForbiddenError` 403 | never | "no access" |
| `NotFoundError` 404 | never | empty state |
| `ConflictError` 409 | never (refetch + merge) | "refresh and re-apply" |
| `RateLimitError` 429 | after `Retry-After` | countdown toast |
| `ServerError` 5xx | backoff | "our fault, retrying" |
| `ParseError` | never | "unexpected response" (and page yourself) |
| Circuit OPEN | nothing to retry | instant "service unavailable" |
