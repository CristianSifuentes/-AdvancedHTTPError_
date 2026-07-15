/**
 * SECTION — NAIVE ERROR HANDLING (the fragile way)
 *
 * A sandbox of widgets written the way fetch code usually gets written.
 * Use the Chaos Control Panel above to inflict each failure mode and
 * observe the naive behavior:
 *
 *   500 / 4xx        → .catch never fires → error body rendered as data →
 *                      TypeError during render → boundary (or white screen)
 *   network failure  → .catch fires, and leaks "Failed to fetch" verbatim
 *   timeout          → spinner for 15 seconds; no deadline exists
 *   malformed JSON   → "Unexpected token" leaked to the user
 *   429              → no Retry-After handling; just fails
 */

import { ErrorBoundary } from '../components/ErrorBoundary';
import { NaiveWidget } from './NaiveWidget';

const ENDPOINTS = ['/api/metrics', '/api/users'];

export function NaiveSection() {
  return (
    <section className="section">
      <h2>2a · Naive Error Handling — the fragile way</h2>
      <p className="muted">
        Set failure modes on <code>/api/metrics</code> or <code>/api/users</code> in the Chaos panel,
        then reload these widgets. Every behavior you'll see is a real production bug.
      </p>
      <div className="mini-grid">
        {ENDPOINTS.map((e) => (
          // The boundary exists only so the DEMO PAGE survives the naive
          // widget's render crash — the naive code itself has none.
          <ErrorBoundary
            key={e}
            label={`naive-${e}`}
            fallback={(error, reset) => (
              <div className="boundary-fallback" role="alert">
                <strong>💥 Naive widget crashed while rendering</strong>
                <p className="small muted"><code>{error.name}: {error.message}</code> — a 4xx/5xx body was treated as data.</p>
                <button className="btn btn-small" onClick={reset}>Remount</button>
              </div>
            )}
          >
            <NaiveWidget endpoint={e} />
          </ErrorBoundary>
        ))}
      </div>
      <div className="callout small">
        <b>The bug inventory:</b> no <code>response.ok</code> check (the fetch gotcha) · error bodies
        parsed as data · render crashes far from the failing request · no timeout (15s spinner) ·
        no retries · one generic message for every failure · technical strings
        (<code>Failed to fetch</code>, <code>Unexpected token</code>) shown to humans.
      </div>
    </section>
  );
}
