# 🛡️ Resilience Control Center — Advanced HTTP Error Handling Lab in React

An educational dashboard that demonstrates how professional apps **classify, handle, recover from, and communicate HTTP errors** — turning failures from crashes into graceful experiences.

Every failure mode is reproducible on demand from the built-in **Chaos API Control Panel**, and every pattern is shown twice: the fragile ("naive") way and the resilient ("professional") way.

## Running the lab

```bash
npm install
npm run dev      # open the printed localhost URL
npm run build    # typecheck + production build
```

## Project layout

```
src/
├── chaos-api/        # Configurable mock backend + control panel (fault injection)
├── errors/           # AppError class hierarchy, handleResponse, error→message mapper, taxonomy data
├── retry/            # retryWithBackoff engine + Retry Visualizer section
├── circuit-breaker/  # CircuitBreaker state machine, per-endpoint registry, dashboard section
├── naive/            # The fragile implementations (deliberately buggy, annotated)
├── resilient/        # The professional API client + resilient widget
├── observability/    # Fake Sentry: fingerprints, breadcrumbs, occurrence counts; offline queue
└── components/       # ErrorBoundary, Toast, and the interactive lab sections
```

Companion file: [`ERROR_HANDLING_CHEATSHEET.md`](./ERROR_HANDLING_CHEATSHEET.md) — copy-paste versions of every pattern.

---

## 1. The full error taxonomy

Every HTTP failure answers three questions: **whose fault is it? · should we retry? · what should the user see?**

| Failure | Typed as | Blame | Retry? | User sees |
|---|---|---|---|---|
| Network failure (DNS, refused, CORS, offline) | `NetworkError` | network | ✅ with backoff (check `navigator.onLine` first) | "Connection problem" + retry |
| Timeout (client-imposed deadline) | `TimeoutError` | unknown | ✅ reads; ⚠️ writes may have been applied — use idempotency keys | "Taking too long" + retry |
| 400 Bad Request | `ValidationError` | client | 🚫 never | Inline field errors |
| 401 Unauthorized (really: unauthenticated) | `UnauthorizedError` | client | 🚫 never — re-authenticate instead | "Session expired" → login |
| 403 Forbidden | `ForbiddenError` | client | 🚫 never | "No access" + contact admin |
| 404 Not Found | `NotFoundError` | client | 🚫 never | Friendly empty state |
| 409 Conflict | `ConflictError` | client | 🚫 not blindly — refetch, merge, resubmit | "Someone else changed this" |
| 422 Unprocessable Entity | `ValidationError` | client | 🚫 never | Inline field errors |
| **429 Too Many Requests** | `RateLimitError` | client | ✅ **after `Retry-After`** — the one 4xx worth retrying | Countdown toast |
| 500 Internal Server Error | `ServerError` | server | ✅ with backoff | "Our fault, try again shortly" |
| 502 Bad Gateway | `ServerError` | server | ✅ with backoff (rolling deploys!) | Same as 500 |
| 503 Service Unavailable | `ServerError` | server | ✅ honor `Retry-After`, else backoff; circuit-breaker territory | "Temporarily unavailable" |
| 504 Gateway Timeout | `ServerError` | server | ✅ with backoff (reads) | "Taking too long" |
| Malformed JSON on a 200 | `ParseError` | server | 🚫 same garbage next time — log loudly | "Unexpected response" |
| Slow but successful | *(not an error)* | — | n/a | Skeleton, then content |

**The golden retry rule: never auto-retry 4xx** — the request itself is wrong, and identical bytes fail identically. The exceptions prove the rule: **429** (the request is fine, the *timing* is wrong) and arguably 408. 5xx and network failures are frequently transient → retry with backoff.

## 2. Why `fetch` doesn't throw on HTTP errors — and how to fix it

`fetch()` **rejects only when the request never completed**: DNS failure, connection refused, CORS block, abort. It rejects with `TypeError: Failed to fetch`. An HTTP 500 is — from fetch's perspective — a *successfully delivered* response, so **the promise resolves**.

The classic bug this causes:

```ts
fetch('/api/metrics')
  .then(res => res.json())      // 500? still "succeeds" — parses the ERROR body
  .then(json => setData(json))  // data = { error: "...", message: "..." }
  .catch(err => setError(err)); // never fires for 4xx/5xx!
// later: data.value.toLocaleString() → TypeError during render → white screen,
// far away from the request that caused it.
```

The fix is a single choke point that checks `response.ok` (true only for status 200–299) and converts every failure into a **typed error**:

```ts
const res = await fetch('/api/metrics');
if (!res.ok) throw classify(res);   // 500 → ServerError, 401 → UnauthorizedError…
return res.json();                  // and even a 200 can throw ParseError
```

Why Axios behaves differently: Axios made a *library decision* to reject on any status outside its `validateStatus` predicate (default: 2xx). Same network, same bytes — different promise semantics. Teams migrating Axios → fetch inherit silent-500 bugs unless they add a `handleResponse`.

## 3. Designing an error class hierarchy

```
AppError (abstract: kind, retryable, blame, endpoint, timestamp)
├── NetworkError      request never completed — no status exists
├── TimeoutError      WE gave up — the server may still have processed it!
├── ParseError        2xx but the body wasn't the JSON promised
└── HttpError         server answered 4xx/5xx (status, body)
    ├── ValidationError   400/422 — carries fieldErrors
    ├── UnauthorizedError 401
    ├── ForbiddenError    403
    ├── NotFoundError     404
    ├── ConflictError     409
    ├── RateLimitError    429 — carries retryAfterMs
    └── ServerError       5xx
```

Design principles:

- **Errors are self-describing**: each class carries `retryable` and `blame`, so the retry engine needs zero status-code knowledge — it just reads `error.retryable`.
- **Control flow = `instanceof` routing**, not `err.message.includes('429')` string sniffing. Order checks most-specific-first (subclasses before `HttpError`).
- **Carry the metadata the handler needs**: `RateLimitError.retryAfterMs`, `ValidationError.fieldErrors`, `HttpError.body`.
- **Preserve the low-level cause** (`new AppError(msg, { cause })`) for debugging, without leaking it to users.

## 4. Exponential backoff, jitter, and retry budgets

- **Exponential backoff**: wait `base × 2^(attempt−1)` — 1s, 2s, 4s… Each failure is evidence the service needs breathing room; give it exponentially more. Cap individual delays (`maxDelayMs`).
- **Jitter**: randomize each delay (this lab uses *full jitter*: `random(0, backoff)`). Without it, every client that failed at t=0 retries at exactly the same instants — the **thundering herd** — re-crushing the server exactly as it recovers.
- **Retry budget**: a hard cap on attempts (and total added latency). Retries multiply traffic: 3 retries per hop across 3 service hops can amplify one click into 27 backend calls.
- **Honor `Retry-After`** on 429/503 — the server told you exactly when to come back; that beats any guess.
- **Never retry non-retryable errors** — the engine checks `error.retryable` and stops instantly on 4xx.
- **Writes are special**: a timed-out POST may have been applied. Don't blindly retry non-idempotent mutations; use idempotency keys.

## 5. Circuit breaker: states and thresholds

Retries heal **blips**; the breaker handles **sustained outages** — it stops hammering a dying server.

```
        failures ≥ threshold              cooldown elapsed
CLOSED ─────────────────────► OPEN ──────────────────────► HALF-OPEN
  ▲   (traffic flows,          (ALL calls rejected           (exactly ONE
  │    failures counted)        instantly — no network)       probe allowed)
  │                                                             │      │
  └──────────── probe succeeds ─────────────────────────────────┘      │
                probe fails → back to OPEN ◄───────────────────────────┘
```

- **Threshold** (here: 3 consecutive failures) — how much evidence of sustained failure you demand.
- **Cooldown** (here: 8s) — how long the sick service gets silence to recover.
- **Half-open** admits exactly one probe: success closes the circuit, failure re-opens it and restarts the cooldown.
- Value delivered: failing calls answer in ~0ms instead of waiting out timeouts, and the struggling backend receives *no* traffic while open. One breaker **per endpoint** (bulkheads) — a dead `/alerts` must not open the circuit for `/users`.
- Composition: **breaker outside, retries inside** — when the circuit is open there's nothing to retry.

## 6. Error Boundaries: capabilities and limits

Boundaries catch errors thrown **during render**, in lifecycle methods, and constructors of the tree below them.

They do **NOT** catch:
- **async errors** (rejected fetch promises — they happen outside render)
- **event handlers** (`onClick` throwing goes to `window.onerror`)
- `setTimeout` / `setInterval` callbacks
- server-side rendering errors
- errors thrown inside the boundary component itself

So boundaries and request-error handling are **complementary**: requests produce error *state* (caught in the data layer, rendered as designed fallbacks); boundaries catch rendering *bugs*. The **bridge pattern** connects them when you want one fallback for both: catch the async error → `setState(error)` → **re-throw it during render** → now the boundary sees it (this is what React Query's `throwOnError` does).

Practical rules: nest boundaries (widget-level failures must not kill the page); give fallbacks a **"Try again"** that resets the boundary and re-mounts the subtree; use **reset keys** so changing inputs (route, userId, active tab) auto-clears a stale error screen; always report boundary catches to observability — a boundary firing is a bug, not an expected error.

## 7. UX patterns for error communication

Choose the channel by **scope + severity**, not by status code:

| Scope of damage | Channel | Example |
|---|---|---|
| One field is wrong | Inline message under the input | 422 validation |
| One action failed; page still valid | Toast with a Retry action | Transient save failure (503) |
| Timing is wrong | Toast with live countdown | 429 with `Retry-After` |
| A whole section's data is gone | Full-section fallback + illustration + retry | Critical load failure |
| Sustained outage | Instant "service unavailable" (from the open circuit) | Breaker OPEN |
| Connectivity lost | Persistent banner + queued mutations | Offline |

Iron rules: **no raw technical strings ever reach a user** ("Failed to fetch", "Unexpected token < in JSON"); every error message answers *what happened* + *what can I do about it*; never let a toast be the only explanation of an empty page — it fades, the emptiness remains; user input is never lost on failure.

## 8. Observability (why `console.log` isn't monitoring)

`console.log` lives in the *user's* devtools and dies with the tab — you never see it, can't count it, can't be alerted by it. Real error monitoring (Sentry, Datadog, Bugsnag) captures:

- **Fingerprints** — a stable hash (error class + endpoint + status) so 10,000 occurrences group into ONE issue with a count. Never fingerprint on message text (variable parts explode the grouping).
- **Breadcrumbs** — the last N user actions/requests before the error: a reproduction recipe, not a mystery.
- **Context** — release, browser, user segment, feature flags; occurrence counts and first/last-seen; severity for triage; alert rules and regression detection.

The lab's Observability section implements a miniature version of exactly this flow.

---

## Self-check questions

1. **Which errors should never be retried, and why? What's the exception?**
   All 4xx client errors — the request itself is wrong, so identical bytes fail identically. The exception is 429 (and arguably 408): the request is fine, the timing is wrong — retry after honoring `Retry-After`.

2. **Why doesn't `fetch` reject on a 500, and what bug does that cause?**
   fetch's contract is transport-level: it rejects only if the request never completed. A 500 is a delivered response, so the promise resolves; naive code parses the error body as data and crashes during render, far from the request. Fix: check `response.ok` in one choke point and throw typed errors.

3. **What does an Error Boundary NOT catch?**
   Async/promise errors, event handler errors, timer callbacks, SSR errors, and errors thrown in the boundary itself. Bridge async errors by storing them in state and re-throwing during render.

4. **Why add jitter to exponential backoff?**
   Without it, all clients that failed together retry at the same synchronized instants (thundering herd), re-crushing the server exactly as it recovers. Randomizing each delay spreads the retry load over time.

5. **Walk through the circuit breaker states. Why is HALF-OPEN needed?**
   CLOSED (normal, counting failures) → OPEN after N consecutive failures (all calls fail instantly, zero network traffic) → after a cooldown, HALF-OPEN admits exactly one probe: success closes the circuit, failure re-opens it. HALF-OPEN exists so recovery is *tested* with one request instead of a full stampede.

6. **Why is retrying a timed-out POST dangerous when retrying a timed-out GET is fine?**
   A timeout means *we* gave up — not that the server didn't process the request. A GET is idempotent; a retried POST may apply the mutation twice (double charge). Mitigation: idempotency keys.

7. **A widget's data fails to load. Toast, inline error, or section fallback — and why?**
   Section fallback: the data *is* the section's content, so the fallback occupies the empty space, explains it, and owns the retry. A toast would fade away and leave an unexplained blank region.

8. **Why is one circuit breaker per endpoint better than one global breaker?**
   Isolation (bulkheads): a dead `/api/alerts` must not open the circuit for the healthy `/api/users`. A global breaker turns one bad dependency into a self-inflicted total outage.

---

## How this composes with the previous labs

- **Service layer**: `resilient/apiClient.ts` *is* the service layer — components never touch `fetch` directly; they receive typed data or typed errors.
- **AbortController**: caller signals thread through the whole stack (timeout per attempt is also an AbortController); unmount cancellation still works and aborts are never treated as failures or retried.
- **React Query**: point `queryFn` at `apiGet`, set `retry: false` (this stack already retries), and use `throwOnError` as the boundary bridge.
