/**
 * SECTION — CIRCUIT BREAKER DASHBOARD
 *
 * Retries fix BLIPS; the breaker handles OUTAGES. After 3 consecutive
 * failures the circuit OPENS: every call fails in ~0ms with
 * CircuitOpenError — no network, no timeout wait, and the sick server gets
 * silence in which to recover. After the cooldown the breaker goes
 * HALF-OPEN and risks exactly ONE probe: success closes the circuit,
 * failure re-opens it and restarts the cooldown.
 */

import { useEffect, useState } from 'react';
import { chaosConfig } from '../chaos-api/chaosConfig';
import { useChaosVersion } from '../chaos-api/ChaosControlPanel';
import { apiGet } from '../resilient/apiClient';
import { getBreaker, useBreakerSnapshot } from './breakerRegistry';
import { CircuitOpenError } from './CircuitBreaker';

const ENDPOINT = '/api/alerts';

interface CallRow {
  id: number;
  time: string;
  result: string;
  tookMs: number;
  network: boolean; // did this call actually hit the (mock) network?
}

let callId = 1;

const STATE_META = {
  CLOSED: { icon: '🟢', blurb: 'Traffic flows normally; failures are being counted.' },
  OPEN: { icon: '🔴', blurb: 'All calls rejected instantly — zero network traffic.' },
  HALF_OPEN: { icon: '🟡', blurb: 'Cooldown over: exactly ONE probe request is allowed through.' },
} as const;

export function CircuitBreakerDashboard() {
  const snapshot = useBreakerSnapshot(ENDPOINT);
  useChaosVersion();
  const [calls, setCalls] = useState<CallRow[]>([]);
  const [, forceTick] = useState(0);

  // Tick while OPEN so the cooldown countdown visibly counts down.
  useEffect(() => {
    if (snapshot.state !== 'OPEN') return;
    const id = setInterval(() => forceTick((t) => t + 1), 500);
    return () => clearInterval(id);
  }, [snapshot.state]);

  const endpointDown = chaosConfig.get(ENDPOINT).mode === '503';

  async function callOnce() {
    const started = Date.now();
    try {
      // Retries off: the breaker demo is cleaner without them layered in.
      await apiGet(ENDPOINT, { retry: { maxAttempts: 1 } });
      record('✅ 200 OK', started, true);
    } catch (error) {
      if (error instanceof CircuitOpenError) {
        // Note tookMs ≈ 0: the answer came from the breaker, not the network.
        record('⛔ CircuitOpenError — failed fast, request never sent', started, false);
      } else {
        record(`✗ ${error instanceof Error ? error.name : 'Error'}`, started, true);
      }
    }
  }

  function record(result: string, started: number, network: boolean) {
    setCalls((c) => [
      { id: callId++, time: new Date().toLocaleTimeString(), result, tookMs: Date.now() - started, network },
      ...c.slice(0, 9),
    ]);
  }

  const meta = STATE_META[snapshot.state];
  const remaining = getBreaker(ENDPOINT).getSnapshot().remainingCooldownMs;

  return (
    <section className="section">
      <h2>5 · Circuit Breaker Dashboard</h2>
      <p className="muted">
        Kill <code>/api/alerts</code>, hammer it, and watch the state machine:
        <b> CLOSED → OPEN → HALF-OPEN → CLOSED</b>.
      </p>

      <div className="row">
        <button
          className={endpointDown ? 'btn' : 'btn btn-danger'}
          onClick={() => chaosConfig.set(ENDPOINT, endpointDown ? 'ok' : '503')}
        >
          {endpointDown ? '🩹 Revive the endpoint (200)' : '💀 Kill the endpoint (503)'}
        </button>
        <button className="btn" onClick={() => void callOnce()}>📞 Call /api/alerts once</button>
        <button
          className="btn"
          onClick={() => {
            // Hammer: 5 sequential calls, like an impatient user mashing reload.
            void (async () => {
              for (let i = 0; i < 5; i++) await callOnce();
            })();
          }}
        >
          🔨 Hammer ×5
        </button>
        <button className="btn btn-small" onClick={() => { getBreaker(ENDPOINT).reset(); setCalls([]); }}>
          Reset breaker
        </button>
      </div>

      <div className="breaker-card">
        <div className={`breaker-state breaker-${snapshot.state.toLowerCase()}`}>
          <span className="breaker-icon">{meta.icon}</span>
          <b>{snapshot.state.replace('_', '-')}</b>
          {snapshot.state === 'OPEN' && remaining > 0 && (
            <span className="tag">half-open probe in {Math.ceil(remaining / 1000)}s</span>
          )}
        </div>
        <p className="small muted">{meta.blurb}</p>
        <div className="breaker-stats small">
          <span>consecutive failures: <b>{snapshot.consecutiveFailures}/{snapshot.failureThreshold}</b></span>
          <span>total calls: <b>{snapshot.totalCalls}</b></span>
          <span>💰 requests saved by the breaker: <b>{snapshot.rejectedCount}</b></span>
        </div>
      </div>

      <div className="table-scroll">
        <table className="log-table">
          <thead><tr><th>Time</th><th>Result</th><th>Duration</th><th>Hit network?</th></tr></thead>
          <tbody>
            {calls.length === 0 && <tr><td colSpan={4} className="muted small">No calls yet.</td></tr>}
            {calls.map((c) => (
              <tr key={c.id}>
                <td className="small nowrap">{c.time}</td>
                <td className="small">{c.result}</td>
                <td className="nowrap">{c.tookMs}ms</td>
                <td>{c.network ? '🌐 yes' : '⚡ no — instant'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="small muted">
        📌 Try the full loop: kill → hammer ×5 (opens after 3 failures; calls 4–5 are instant) → wait out
        the 8s cooldown → call once while still dead (probe fails, re-opens) → revive → wait → call
        (probe succeeds, circuit closes). Retries + breaker compose: retries INSIDE, breaker OUTSIDE.
      </p>
    </section>
  );
}
