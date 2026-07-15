/**
 * CHAOS API — the mock transport.
 *
 * `chaosFetch` is a drop-in replacement for `window.fetch` that simulates a
 * backend whose behavior you control from the Chaos Control Panel.
 *
 * CRITICAL LESSON baked into this file — it faithfully reproduces the real
 * fetch() contract:
 *
 *   • fetch REJECTS only on *network-level* failures (DNS, connection reset,
 *     CORS block, user offline) — with a TypeError("Failed to fetch").
 *   • fetch RESOLVES SUCCESSFULLY on 400, 404, 500, 503... An HTTP error is,
 *     from fetch's point of view, a *successful* exchange of bytes.
 *
 * That asymmetry is the #1 source of broken error handling in fetch-based
 * apps: `.catch()` never fires on a 500, code happily reads `undefined`
 * fields off an error body, and the UI crashes far away from the cause.
 * (Axios differs: it rejects on any status outside 2xx by default, which is
 * why teams migrating from Axios to fetch get bitten so often.)
 */

import { chaosConfig, type FailureMode } from './chaosConfig';

/** Cancellable sleep — respects AbortSignal like a real in-flight request. */
function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError());
    const id = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(id);
      reject(abortError());
    }
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function abortError(): Error {
  // Real fetch rejects with a DOMException named "AbortError".
  return new DOMException('The operation was aborted.', 'AbortError');
}

const STATUS_TEXT: Record<number, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  409: 'Conflict',
  422: 'Unprocessable Entity',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
  504: 'Gateway Timeout',
};

/** Fake payloads so successful responses have something to render. */
function successBody(endpoint: string): unknown {
  const now = new Date().toISOString();
  switch (endpoint) {
    case '/api/metrics':
      return { title: 'Requests / min', value: 1240 + Math.floor(Math.random() * 100), trend: '+4.2%', updatedAt: now };
    case '/api/users':
      return { title: 'Active users', value: 87 + Math.floor(Math.random() * 10), trend: '+1.1%', updatedAt: now };
    case '/api/orders':
      return { title: 'Open orders', value: 32 + Math.floor(Math.random() * 5), trend: '-0.8%', updatedAt: now };
    case '/api/alerts':
      return { title: 'Alerts (24h)', value: Math.floor(Math.random() * 4), trend: '0%', updatedAt: now };
    case '/api/save':
      return { saved: true, id: Math.random().toString(36).slice(2, 8), updatedAt: now };
    default:
      return { title: endpoint, value: Math.floor(Math.random() * 1000), trend: '+0.0%', updatedAt: now };
  }
}

export interface ChaosFetchInit {
  method?: string;
  signal?: AbortSignal;
}

/**
 * The mock backend. Returns a real `Response` object so all downstream code
 * (`response.ok`, `response.status`, `response.json()`) behaves exactly as
 * it would against a live server.
 */
export async function chaosFetch(endpoint: string, init: ChaosFetchInit = {}): Promise<Response> {
  const { signal } = init;
  const mode: FailureMode = chaosConfig.consume(endpoint);

  // Base latency so the lab feels like a network, not a function call.
  await delay(150 + Math.random() * 250, signal);

  switch (mode) {
    case 'ok':
      return jsonResponse(200, successBody(endpoint));

    case 'slow':
      // Slow-but-successful: the request is FINE. If your UX melts down on a
      // 3s response you have a loading-state problem, not an error problem.
      await delay(3000, signal);
      return jsonResponse(200, successBody(endpoint));

    case 'network':
      // The ONLY case (besides aborts) where real fetch rejects.
      // No status code exists — the request never completed.
      throw new TypeError('Failed to fetch');

    case 'timeout':
      // The server will "answer" in 15s. Note that fetch itself has NO
      // timeout — without an AbortController deadline the naive client
      // hangs here forever (well, 15s) with a spinner.
      await delay(15000, signal);
      return jsonResponse(200, successBody(endpoint));

    case 'malformed-json': {
      // 200 OK, Content-Type says JSON... but the body is truncated garbage.
      // response.ok is true, so only response.json() reveals the problem —
      // a failure mode most apps never test.
      return new Response('{"title": "Requests / min", "value": 12', {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    case '429':
      // Well-behaved rate limiters tell you WHEN to come back.
      return new Response(
        JSON.stringify({ error: 'rate_limited', message: 'Too many requests' }),
        {
          status: 429,
          headers: { 'Content-Type': 'application/json', 'Retry-After': '5' },
        },
      );

    default: {
      // Every other configured HTTP error status.
      const status = Number(mode);
      return new Response(
        JSON.stringify({ error: STATUS_TEXT[status] ?? 'Error', message: `Simulated ${status} from ${endpoint}` }),
        { status, headers: { 'Content-Type': 'application/json' } },
      );
    }
  }
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
