/**
 * SECTION — GRACEFUL DEGRADATION
 *
 * A dashboard fans out to 4 endpoints. One dies. Two philosophies:
 *
 *  NAIVE: Promise.all + one shared error/loading state. One failure rejects
 *  the WHOLE all(); 100% of the UI is held hostage by its least reliable
 *  dependency. (And with the crash-y naive widget pattern it's worse —
 *  the page dies entirely.)
 *
 *  PROFESSIONAL: each widget owns its request, its loading state, its
 *  error state, and its own retry. Failures are contained by design —
 *  3 widgets render, the 4th apologizes politely. This is Promise.allSettled
 *  thinking, expressed in components.
 */

import { useEffect, useState } from 'react';
import { chaosConfig, type Endpoint } from '../chaos-api/chaosConfig';
import { chaosFetch } from '../chaos-api/chaosFetch';
import { ResilientWidget } from '../resilient/ResilientWidget';
import { useChaosVersion } from '../chaos-api/ChaosControlPanel';

const WIDGET_ENDPOINTS: Endpoint[] = ['/api/metrics', '/api/users', '/api/orders', '/api/alerts'];
const VICTIM: Endpoint = '/api/orders';

interface WidgetData { title: string; value: number; trend: string }

function NaiveDashboard({ round }: { round: number }) {
  const [state, setState] = useState<'idle' | 'loading' | 'error' | 'done'>('idle');
  const [data, setData] = useState<WidgetData[]>([]);

  useEffect(() => {
    let cancelled = false;
    setState('loading');
    setData([]);
    // ❌ All-or-nothing: Promise.all rejects if ANY endpoint fails…
    Promise.all(
      WIDGET_ENDPOINTS.map((e) => chaosFetch(e).then((r) => r.json() as Promise<WidgetData>)),
    )
      .then((all) => { if (!cancelled) { setData(all); setState('done'); } })
      // …and remember the fetch gotcha: a 500 does NOT reject, so with an
      // HTTP failure this .catch may not even fire — instead `all` contains
      // an error body and rendering breaks. Network failure DOES land here.
      .catch(() => { if (!cancelled) setState('error'); });
    return () => { cancelled = true; };
  }, [round]);

  if (state === 'loading') return <div className="widget"><div className="spinner" /> One global spinner for everything…</div>;
  if (state === 'error') return <div className="widget widget-error">Something went wrong. (All four widgets — even the three healthy ones.)</div>;
  return (
    <div className="mini-grid">
      {data.map((d, i) => (
        <div key={i} className="widget widget-naive">
          <h4>{d.title ?? '💥 (error body as data)'}</h4>
          <div className="widget-value">{typeof d.value === 'number' ? d.value.toLocaleString() : '—'}</div>
        </div>
      ))}
    </div>
  );
}

export function GracefulDegradation() {
  const [round, setRound] = useState(0);
  useChaosVersion();
  const victimDown = chaosConfig.get(VICTIM).mode !== 'ok';

  return (
    <section className="section">
      <h2>8 · Graceful Degradation</h2>
      <p className="muted">
        Four widgets, four endpoints. Kill one — should the other three suffer for it?
      </p>
      <div className="row">
        <button
          className={victimDown ? 'btn' : 'btn btn-danger'}
          onClick={() => chaosConfig.set(VICTIM, victimDown ? 'ok' : 'network')}
        >
          {victimDown ? `🩹 Revive ${VICTIM}` : `💀 Kill ${VICTIM} (network failure)`}
        </button>
        <button className="btn" onClick={() => setRound((r) => r + 1)}>↻ Reload both dashboards</button>
      </div>

      <div className="compare-grid">
        <div className="compare-col">
          <h4>❌ Naive: <code>Promise.all</code> + one shared state</h4>
          <NaiveDashboard round={round} />
          <p className="small muted">
            One failing endpoint takes 4/4 widgets down. The page's availability equals the
            availability of its <em>least</em> reliable dependency multiplied out.
          </p>
        </div>
        <div className="compare-col">
          <h4>✅ Professional: independent widgets, independent failures</h4>
          <div className="mini-grid" key={round}>
            {WIDGET_ENDPOINTS.map((e) => (
              <ResilientWidget key={e} endpoint={e} useBreaker={false} />
            ))}
          </div>
          <p className="small muted">
            3 widgets render normally; the dead one shows its own compact fallback with its own
            retry. Partial data beats no data — this is <code>Promise.allSettled</code> thinking as components.
          </p>
        </div>
      </div>
    </section>
  );
}
