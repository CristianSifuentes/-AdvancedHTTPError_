/**
 * CHAOS API — configuration store.
 *
 * Every mock endpoint can be forced into a specific failure mode from the
 * control panel. This is the heart of the lab: instead of *hoping* your
 * error handling works, you reproduce every failure ON DEMAND and watch
 * how the naive and the resilient implementations react to it.
 *
 * Real-world equivalents of this idea: MSW handlers with error overrides,
 * Netflix's Chaos Monkey, Toxiproxy, fault-injection in service meshes.
 */

export type FailureMode =
  | 'ok'             // 200 with valid JSON
  | 'slow'           // 200 but after a 3s delay (tests spinners / perceived perf)
  | 'network'        // request never reaches a server → fetch REJECTS (TypeError)
  | 'timeout'        // server "responds" after 15s → client-side deadline should fire
  | 'malformed-json' // 200 but body is not valid JSON → response.json() throws
  | '400' | '401' | '403' | '404' | '409' | '422'
  | '429'            // includes a Retry-After header — the one 4xx worth retrying
  | '500' | '502' | '503' | '504';

export interface EndpointConfig {
  mode: FailureMode;
  /**
   * Optional "script": apply `mode` for this many requests, then revert to 'ok'.
   * Used by the Retry Visualizer ("fail twice then succeed") and the Circuit
   * Breaker demo ("server recovers while the circuit is open").
   */
  times?: number;
}

/** The mock endpoints the dashboard consumes. */
export const ENDPOINTS = [
  '/api/metrics',
  '/api/users',
  '/api/orders',
  '/api/alerts',
  '/api/save',
  '/api/flaky',
] as const;

export type Endpoint = (typeof ENDPOINTS)[number];

const configs = new Map<string, EndpointConfig>(
  ENDPOINTS.map((e) => [e, { mode: 'ok' as FailureMode }]),
);

type Listener = () => void;
const listeners = new Set<Listener>();
let version = 0; // snapshot counter for useSyncExternalStore

function emit() {
  version++;
  listeners.forEach((l) => l());
}

export const chaosConfig = {
  get(endpoint: string): EndpointConfig {
    return configs.get(endpoint) ?? { mode: 'ok' };
  },

  set(endpoint: string, mode: FailureMode, times?: number) {
    configs.set(endpoint, { mode, times });
    emit();
  },

  /**
   * Called by chaosFetch on every request: consumes one "scripted" failure
   * if a `times` budget exists, reverting to 'ok' when it runs out.
   */
  consume(endpoint: string): FailureMode {
    const cfg = configs.get(endpoint) ?? { mode: 'ok' as FailureMode };
    if (cfg.times !== undefined) {
      if (cfg.times <= 0) {
        configs.set(endpoint, { mode: 'ok' });
        emit();
        return 'ok';
      }
      configs.set(endpoint, { mode: cfg.mode, times: cfg.times - 1 });
      emit();
    }
    return cfg.mode;
  },

  resetAll() {
    ENDPOINTS.forEach((e) => configs.set(e, { mode: 'ok' }));
    emit();
  },

  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },

  getVersion() {
    return version;
  },
};
