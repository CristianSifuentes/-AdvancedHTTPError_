/**
 * THE ERROR TAXONOMY — data for the interactive explorer.
 *
 * The mental model to internalize: for ANY failure, answer three questions —
 *   1. Whose fault is it?      (client / server / network)
 *   2. Should we retry?        (no / yes / with backoff / after Retry-After)
 *   3. What should the user see?
 * If you can answer those three instantly for every row below, you can
 * design the error handling for any app.
 */

import type { FailureMode } from '../chaos-api/chaosConfig';

export interface TaxonomyEntry {
  id: FailureMode;
  label: string;
  errorClass: string;
  meaning: string;
  blame: 'client' | 'server' | 'network' | 'unknown';
  retry: 'never' | 'backoff' | 'retry-after' | 'n/a';
  retryWhy: string;
  userSees: string;
}

export const TAXONOMY: TaxonomyEntry[] = [
  {
    id: 'network',
    label: 'Network failure',
    errorClass: 'NetworkError',
    meaning: 'The request never completed: DNS failure, connection refused, CORS block, device offline. The ONLY case where fetch itself rejects (TypeError).',
    blame: 'network',
    retry: 'backoff',
    retryWhy: 'Often transient (flaky wifi, brief outage). Check navigator.onLine first — retrying while offline is pointless.',
    userSees: '“Connection problem — check your internet” + retry button',
  },
  {
    id: 'timeout',
    label: 'Timeout',
    errorClass: 'TimeoutError',
    meaning: 'WE gave up waiting (fetch has no built-in timeout — you must impose one with AbortController). The server may still have processed the request!',
    blame: 'unknown',
    retry: 'backoff',
    retryWhy: 'Safe for reads (GET). Dangerous for non-idempotent writes — the operation may have succeeded. Use idempotency keys.',
    userSees: '“Taking too long — try again” + retry button',
  },
  {
    id: '400',
    label: '400 Bad Request',
    errorClass: 'ValidationError',
    meaning: 'The server could not understand the request: malformed syntax, missing parameters, wrong types.',
    blame: 'client',
    retry: 'never',
    retryWhy: 'The same bytes will fail the same way forever. Fix the request, not the timing.',
    userSees: 'Inline validation messages next to the offending fields',
  },
  {
    id: '401',
    label: '401 Unauthorized',
    errorClass: 'UnauthorizedError',
    meaning: 'Misnamed — really means UNAUTHENTICATED. Credentials are missing, invalid, or expired.',
    blame: 'client',
    retry: 'never',
    retryWhy: 'Retrying with the same expired token yields the same 401. The recovery is re-authentication (refresh token or login redirect).',
    userSees: '“Session expired, please sign in” → redirect to login',
  },
  {
    id: '403',
    label: '403 Forbidden',
    errorClass: 'ForbiddenError',
    meaning: 'Authenticated, but not allowed. The server knows who you are and the answer is no.',
    blame: 'client',
    retry: 'never',
    retryWhy: 'Permissions don’t change between retries. Hammering a 403 looks like an attack.',
    userSees: '“You don’t have access” + contact-admin hint. Hide the feature if possible.',
  },
  {
    id: '404',
    label: '404 Not Found',
    errorClass: 'NotFoundError',
    meaning: 'The resource doesn’t exist: deleted, wrong ID, stale link.',
    blame: 'client',
    retry: 'never',
    retryWhy: 'It won’t materialize on attempt #3. (Exception: read-your-writes lag after a create — that’s a design smell to fix elsewhere.)',
    userSees: 'Friendly empty/“not found” state, navigation back to safety',
  },
  {
    id: '409',
    label: '409 Conflict',
    errorClass: 'ConflictError',
    meaning: 'The request clashes with current server state: version conflict, duplicate creation, edit collision.',
    blame: 'client',
    retry: 'never',
    retryWhy: 'Blind retry re-submits the stale state. Correct recovery: refetch, merge/rebase the change, resubmit NEW bytes.',
    userSees: '“Someone else changed this — refresh and re-apply your edit”',
  },
  {
    id: '422',
    label: '422 Unprocessable Entity',
    errorClass: 'ValidationError',
    meaning: 'Syntax was fine, semantics were not: email malformed, date in the past, business rule violated. The classic form-validation status.',
    blame: 'client',
    retry: 'never',
    retryWhy: 'Same input → same rejection. The user must change something.',
    userSees: 'Field-level inline errors, submit button re-enabled',
  },
  {
    id: '429',
    label: '429 Too Many Requests',
    errorClass: 'RateLimitError',
    meaning: 'Rate limited. The request is FINE — the timing is not. Often includes Retry-After telling you exactly when to come back.',
    blame: 'client',
    retry: 'retry-after',
    retryWhy: 'THE exception among 4xx: retry, but only after honoring Retry-After (or exponential backoff if absent). Retrying immediately makes it worse.',
    userSees: 'Toast: “Too many requests — retrying in 5s” with countdown',
  },
  {
    id: '500',
    label: '500 Internal Server Error',
    errorClass: 'ServerError',
    meaning: 'Unhandled exception on the server. Their bug, not yours.',
    blame: 'server',
    retry: 'backoff',
    retryWhy: 'Might be a transient crash of one instance behind the load balancer. Retry a couple of times with backoff, then surface a fallback.',
    userSees: '“Something broke on our side — try again shortly” + retry',
  },
  {
    id: '502',
    label: '502 Bad Gateway',
    errorClass: 'ServerError',
    meaning: 'A proxy/load balancer got a bad response from the upstream server (crashed pod, deploy in progress).',
    blame: 'server',
    retry: 'backoff',
    retryWhy: 'Very often transient (rolling deploys!). Prime candidate for backoff retry.',
    userSees: 'Same as 500 — users don’t care about your proxy topology',
  },
  {
    id: '503',
    label: '503 Service Unavailable',
    errorClass: 'ServerError',
    meaning: 'The server is overloaded or in maintenance. May include Retry-After.',
    blame: 'server',
    retry: 'retry-after',
    retryWhy: 'Honor Retry-After if present, else backoff — and this is where a CIRCUIT BREAKER earns its keep: stop hammering an overloaded service.',
    userSees: '“Service temporarily unavailable” + auto-retry indicator',
  },
  {
    id: '504',
    label: '504 Gateway Timeout',
    errorClass: 'ServerError',
    meaning: 'The proxy gave up waiting for the upstream. Like a client timeout, but it happened inside their infrastructure.',
    blame: 'server',
    retry: 'backoff',
    retryWhy: 'Retry reads with backoff. Same idempotency caution as TimeoutError for writes.',
    userSees: '“Taking too long — try again” + retry',
  },
  {
    id: 'malformed-json',
    label: 'Malformed JSON (200!)',
    errorClass: 'ParseError',
    meaning: 'Status 200, but the body is not parseable: truncated response, HTML error page served with a 200, proxy corruption.',
    blame: 'server',
    retry: 'never',
    retryWhy: 'The server will serve the same garbage again. Log loudly — this is a server bug wearing a success costume.',
    userSees: '“Unexpected response — we’ve logged it” + retry as a courtesy',
  },
  {
    id: 'slow',
    label: 'Slow but successful',
    errorClass: '(none — not an error)',
    meaning: 'A 200 that takes 3s. Not a failure — a UX test. Does your UI show a spinner? Skeletons? Does it avoid layout jank when data lands?',
    blame: 'server',
    retry: 'n/a',
    retryWhy: 'Nothing to retry. But if p95 latency looks like this, consider a client-side timeout + retry-once policy (hedging).',
    userSees: 'Loading skeleton, then normal content',
  },
];
