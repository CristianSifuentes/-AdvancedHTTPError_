/**
 * SECTION — ERROR BOUNDARY LAB
 *
 * Three experiments:
 *  A) Render error → boundary catches it. ✅
 *  B) Async (fetch) error → boundary does NOT catch it (the rejection
 *     happens outside render) — until we BRIDGE it: store the error in
 *     state and re-throw during render.
 *  C) Nested boundaries: a widget-level crash stays inside its own frame;
 *     the page-level boundary (and the rest of the page) never notices.
 */

import { useEffect, useState } from 'react';
import { ErrorBoundary } from './ErrorBoundary';
import { chaosConfig } from '../chaos-api/chaosConfig';
import { apiGet } from '../resilient/apiClient';

/* ---------- A: a component that crashes during RENDER ---------- */

function RenderBomb({ armed }: { armed: boolean }) {
  if (armed) {
    // Thrown while React is rendering → getDerivedStateFromError sees it.
    throw new Error('Boom: exception thrown during render');
  }
  return <div className="widget">😌 Rendering fine. Arm the bomb to crash this subtree.</div>;
}

/* ---------- B: async error, unbridged vs bridged ---------- */

function AsyncBomb({ bridge }: { bridge: boolean }) {
  const [asyncError, setAsyncError] = useState<Error | null>(null);
  const [status, setStatus] = useState('idle');

  // THE BRIDGE: re-throw the async error during render. NOW it's a render
  // error, and the boundary above catches it. This is what React Query's
  // `throwOnError: true` does for you.
  if (bridge && asyncError) throw asyncError;

  async function fail() {
    setStatus('fetching…');
    chaosConfig.set('/api/flaky', '500', 1);
    try {
      await apiGet('/api/flaky', { useBreaker: false, retry: { maxAttempts: 1 } });
      setStatus('succeeded?!');
    } catch (err) {
      if (bridge) {
        setAsyncError(err as Error); // → state → re-thrown on next render ↑
      } else {
        // Unbridged: the promise rejected, we caught it, the boundary never
        // knew. (If we had NOT caught it, it still wouldn't reach the
        // boundary — it would just be an unhandled rejection in the console.)
        setStatus(`caught ${err instanceof Error ? err.name : 'error'} in the handler — boundary did NOT fire`);
      }
    } finally {
      chaosConfig.set('/api/flaky', 'ok');
    }
  }

  return (
    <div className="widget">
      <p className="small">{bridge ? 'Bridged: async error → setState → thrown in render' : 'No bridge: async error stays in the handler'}</p>
      <button className="btn btn-small" onClick={() => void fail()}>Fetch a 500</button>
      <p className="small muted">{status}</p>
    </div>
  );
}

/* ---------- C: nested boundaries ---------- */

function CrashyWidget() {
  const [count, setCount] = useState(0);
  if (count >= 3) throw new Error('Widget exploded at count 3');
  return (
    <div className="widget">
      <p className="small">I crash when the count hits 3.</p>
      <button className="btn btn-small" onClick={() => setCount((c) => c + 1)}>count: {count}</button>
    </div>
  );
}

function StableWidget() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, []);
  return (
    <div className="widget">
      <p className="small">😎 Unbothered neighbor — alive for {seconds}s.</p>
      <p className="small muted">If my sibling's crash killed the page, this timer would stop.</p>
    </div>
  );
}

export function ErrorBoundaryLab() {
  const [armed, setArmed] = useState(false);

  return (
    <section className="section">
      <h2>6 · Error Boundary Lab</h2>
      <p className="muted">
        Boundaries catch <b>render-time</b> errors. They do <b>not</b> catch async errors, event
        handlers, or timers — those need the <b>bridge pattern</b>: error → state → re-throw in render.
      </p>

      <div className="lab-grid">
        <div className="lab-cell">
          <h4>A · Render error → caught ✅</h4>
          <label className="row small">
            <input type="checkbox" checked={armed} onChange={(e) => setArmed(e.target.checked)} />
            arm the render bomb
          </label>
          {/* resetKeys: unchecking the box auto-resets the boundary. */}
          <ErrorBoundary label="render-bomb" resetKeys={[armed]}>
            <RenderBomb armed={armed} />
          </ErrorBoundary>
        </div>

        <div className="lab-cell">
          <h4>B1 · Async error, no bridge → NOT caught ❌</h4>
          <ErrorBoundary label="async-unbridged">
            <AsyncBomb bridge={false} />
          </ErrorBoundary>
        </div>

        <div className="lab-cell">
          <h4>B2 · Async error, bridged → caught ✅</h4>
          <ErrorBoundary
            label="async-bridged"
            fallback={(error, reset) => (
              <div className="boundary-fallback" role="alert">
                <strong>Boundary caught the bridged async error.</strong>
                <p className="small muted"><code>{error.name}</code> was set into state, re-thrown during render, and THEN the boundary saw it.</p>
                <button className="btn btn-small" onClick={reset}>Try again (re-mounts subtree)</button>
              </div>
            )}
          >
            <AsyncBomb bridge={true} />
          </ErrorBoundary>
        </div>

        <div className="lab-cell">
          <h4>C · Nested boundaries: contained blast radius</h4>
          <div className="row">
            <ErrorBoundary label="widget-level">
              <CrashyWidget />
            </ErrorBoundary>
            <StableWidget />
          </div>
          <p className="small muted">
            The crashy widget has its OWN boundary, so its neighbor (and this page-level section)
            keep running. "Try again" re-mounts only the failed subtree — fresh state, count back to 0.
          </p>
        </div>
      </div>

      <div className="callout small">
        <b>Not caught by boundaries (memorize):</b> event handlers · async/await &amp; promises ·
        setTimeout/setInterval · SSR · errors in the boundary itself. Handle those in the data layer
        (typed errors → state) and reserve boundaries for rendering bugs — or bridge deliberately.
      </div>
    </section>
  );
}
