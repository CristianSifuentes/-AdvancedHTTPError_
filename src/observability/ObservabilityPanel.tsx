/**
 * SECTION — OBSERVABILITY SIMULATION (the fake Sentry panel)
 *
 * Every error captured anywhere in this app (the resilient client, error
 * boundaries) lands here, grouped by FINGERPRINT with occurrence counts and
 * the breadcrumb trail that preceded the FIRST occurrence.
 *
 * Why console.log isn't monitoring:
 *  • it lives in the USER's devtools and dies with the tab — you never see it
 *  • no aggregation: you can't tell 1 user hit this from 10,000
 *  • no alerting: nothing pages you at 3am when the error rate spikes
 *  • no context: no release, browser, user segment, preceding actions
 * Real tools (Sentry, Datadog, Bugsnag) capture all of that, symbolicate
 * stack traces through source maps, and detect regressions per release.
 */

import { useObservability, observability } from './errorLog';

const SEVERITY_TONE: Record<string, string> = {
  info: 'sev-info',
  warning: 'sev-warning',
  error: 'sev-error',
  critical: 'sev-critical',
};

export function ObservabilityPanel() {
  const { errors, breadcrumbs } = useObservability();

  return (
    <section className="section">
      <h2>9 · Observability Simulation</h2>
      <p className="muted">
        Every error caught anywhere in this lab is captured here — grouped by fingerprint
        (<code>class:status:endpoint</code>), counted, with breadcrumbs. Trigger failures in other
        sections and come back.
      </p>
      <div className="row">
        <button className="btn btn-small" onClick={() => observability.clear()}>Clear all</button>
        <button
          className="btn btn-small"
          onClick={() => observability.addBreadcrumb('ui', 'User clicked "Add test breadcrumb"')}
        >
          Add test breadcrumb
        </button>
      </div>

      <div className="compare-grid">
        <div className="compare-col">
          <h4>🐛 Issues (grouped by fingerprint)</h4>
          {errors.length === 0 && <p className="muted small">No errors captured yet. Go break something 🙂</p>}
          {errors.map((e) => (
            <details key={e.fingerprint} className="issue-card">
              <summary>
                <span className={`sev-dot ${SEVERITY_TONE[e.severity]}`} />
                <code>{e.errorClass}</code>
                {e.status && <span className="tag">{e.status}</span>}
                {e.endpoint && <span className="tag">{e.endpoint}</span>}
                <b className="issue-count">×{e.count}</b>
              </summary>
              <div className="issue-body small">
                <p><b>message:</b> {e.message}</p>
                <p><b>fingerprint:</b> <code>{e.fingerprint}</code> — identical errors group here instead of flooding the list</p>
                <p><b>first seen:</b> {new Date(e.firstSeen).toLocaleTimeString()} · <b>last seen:</b> {new Date(e.lastSeen).toLocaleTimeString()} · <b>severity:</b> {e.severity}</p>
                <b>Breadcrumbs before first occurrence:</b>
                {e.breadcrumbs.length === 0 ? (
                  <p className="muted">none recorded</p>
                ) : (
                  <ul className="crumbs">
                    {e.breadcrumbs.map((b, i) => (
                      <li key={i}>
                        <span className="muted">{new Date(b.timestamp).toLocaleTimeString()}</span>{' '}
                        <span className="tag">{b.category}</span> {b.message}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </details>
          ))}
        </div>

        <div className="compare-col">
          <h4>🍞 Live breadcrumb trail (last {breadcrumbs.length})</h4>
          <ul className="crumbs">
            {breadcrumbs.length === 0 && <li className="muted small">No activity yet.</li>}
            {[...breadcrumbs].reverse().map((b, i) => (
              <li key={i} className="small">
                <span className="muted">{new Date(b.timestamp).toLocaleTimeString()}</span>{' '}
                <span className="tag">{b.category}</span> {b.message}
              </li>
            ))}
          </ul>
          <div className="callout small">
            <b>Why breadcrumbs matter:</b> "NullPointerException" alone is a mystery. "Clicked Save →
            POST /api/save → 409 → clicked Retry → crash" is a reproduction recipe. Real tools record
            navigation, clicks, requests, and console output automatically.
          </div>
        </div>
      </div>
    </section>
  );
}
