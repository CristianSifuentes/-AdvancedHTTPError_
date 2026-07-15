/**
 * SECTION — CUSTOM ERROR HIERARCHY IN ACTION
 *
 * The payoff of typed errors is that CONTROL FLOW becomes instanceof
 * routing. One catch block, many precise reactions:
 *
 *   if (err instanceof RateLimitError)    → wait retryAfterMs, retry
 *   if (err instanceof UnauthorizedError) → redirect to /login
 *   if (err instanceof ValidationError)   → paint err.fieldErrors inline
 *   if (err instanceof ServerError)       → backoff retry, then fallback
 *
 * Compare with the string-matching alternative — brittle, unlocalizable,
 * and silently wrong the day the backend edits a message:
 *   if (err.message.includes('429'))  // 🙈
 */

import { useState } from 'react';
import { chaosConfig, type FailureMode } from '../chaos-api/chaosConfig';
import { apiGet } from '../resilient/apiClient';
import { RateLimitError, UnauthorizedError, ValidationError, ServerError, AppError, HttpError } from '../errors/AppError';

const ENDPOINT = '/api/flaky';

interface LogRow {
  id: number;
  time: string;
  errorClass: string;
  status?: number;
  endpoint?: string;
  routedTo: string;
}

let rowId = 1;

const SCENARIOS: { mode: FailureMode; label: string }[] = [
  { mode: '429', label: 'Throw RateLimitError (429)' },
  { mode: '401', label: 'Throw UnauthorizedError (401)' },
  { mode: '422', label: 'Throw ValidationError (422)' },
  { mode: '500', label: 'Throw ServerError (500)' },
];

export function HierarchyLab() {
  const [log, setLog] = useState<LogRow[]>([]);
  const [busy, setBusy] = useState(false);

  async function run(mode: FailureMode) {
    setBusy(true);
    chaosConfig.set(ENDPOINT, mode, 1);
    try {
      await apiGet(ENDPOINT, { useBreaker: false, retry: { maxAttempts: 1 } });
    } catch (err) {
      // ⬇ THE demo: one catch, instanceof routing. Order matters — most
      // specific classes first, since instanceof matches parents too.
      let routedTo: string;
      if (err instanceof RateLimitError) {
        routedTo = `→ retry engine: wait ${err.retryAfterMs ?? '?'}ms (from Retry-After), then retry`;
      } else if (err instanceof UnauthorizedError) {
        routedTo = '→ auth flow: clear session, redirect to /login (simulated)';
      } else if (err instanceof ValidationError) {
        routedTo = '→ form layer: render fieldErrors inline, never retry';
      } else if (err instanceof ServerError) {
        routedTo = '→ retry with backoff; on exhaustion show section fallback';
      } else if (err instanceof AppError) {
        routedTo = `→ generic ${err.kind} handling (blame: ${err.blame}, retryable: ${err.retryable})`;
      } else {
        routedTo = '→ unknown error: report + generic fallback';
      }

      setLog((l) => [
        {
          id: rowId++,
          time: new Date().toLocaleTimeString(),
          errorClass: err instanceof Error ? err.name : 'Unknown',
          status: err instanceof HttpError ? err.status : undefined,
          endpoint: err instanceof AppError ? err.endpoint : undefined,
          routedTo,
        },
        ...l,
      ]);
    } finally {
      chaosConfig.set(ENDPOINT, 'ok');
      setBusy(false);
    }
  }

  return (
    <section className="section">
      <h2>3 · Custom Error Hierarchy in Action</h2>
      <p className="muted">
        One <code>catch</code> block, <code>instanceof</code> routing. Each error class carries the
        metadata its handler needs — <code>retryAfterMs</code>, <code>fieldErrors</code>, <code>status</code>.
      </p>
      <div className="row">
        {SCENARIOS.map((s) => (
          <button key={s.mode} className="btn" disabled={busy} onClick={() => void run(s.mode)}>
            {s.label}
          </button>
        ))}
      </div>
      <div className="table-scroll">
        <table className="log-table">
          <thead>
            <tr><th>Time</th><th>Class</th><th>Status</th><th>Endpoint</th><th>instanceof routing decided…</th></tr>
          </thead>
          <tbody>
            {log.length === 0 && (
              <tr><td colSpan={5} className="muted small">No errors caught yet — throw one above.</td></tr>
            )}
            {log.map((row) => (
              <tr key={row.id}>
                <td className="nowrap small">{row.time}</td>
                <td><code>{row.errorClass}</code></td>
                <td>{row.status ?? '—'}</td>
                <td className="small">{row.endpoint ?? '—'}</td>
                <td className="small">{row.routedTo}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
