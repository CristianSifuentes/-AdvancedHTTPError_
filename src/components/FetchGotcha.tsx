/**
 * SECTION — THE FETCH GOTCHA, VISUALIZED
 *
 * The single most important fact in this whole lab:
 *
 *     fetch() REJECTS only when the request never completed
 *     (network failure, CORS, abort). An HTTP 500 is — to fetch —
 *     a SUCCESSFULLY delivered response. The promise RESOLVES.
 *
 * So `.catch()` around a bare fetch is not error handling for HTTP errors;
 * it's error handling for cables. `response.ok` (status 200–299) is the
 * check that separates real success from delivered failure.
 *
 * Why Axios behaves differently: Axios made a LIBRARY DECISION to reject
 * the promise for any status outside `validateStatus` (default 2xx). Same
 * network, same bytes — different promise semantics. Teams switching from
 * Axios to fetch inherit silent-500 bugs unless they add a handleResponse.
 */

import { useState } from 'react';
import { chaosConfig } from '../chaos-api/chaosConfig';
import { NaiveWidget } from '../naive/NaiveWidget';
import { ResilientWidget } from '../resilient/ResilientWidget';
import { ErrorBoundary } from './ErrorBoundary';

const ENDPOINT = '/api/metrics';

export function FetchGotcha() {
  const [round, setRound] = useState(0);
  const [mode, setMode] = useState<'ok' | '500'>('ok');

  function run(next: 'ok' | '500') {
    chaosConfig.set(ENDPOINT, next);
    setMode(next);
    setRound((r) => r + 1); // remounts both widgets → fresh fetch each
  }

  return (
    <section className="section">
      <h2>2 · The <code>fetch</code> Gotcha, Visualized</h2>
      <p className="muted">
        Same endpoint, same 500 response, two implementations. <code>fetch</code> <b>resolves</b> on
        a 500 — watch what each does with that fact.
      </p>

      <div className="row">
        <button className="btn" onClick={() => run('ok')}>Serve 200 OK</button>
        <button className="btn btn-danger" onClick={() => run('500')}>Serve 500 💥</button>
        <span className="tag">current: {mode === 'ok' ? '200 OK' : '500 Internal Server Error'}</span>
      </div>

      <div className="compare-grid" key={round}>
        <div className="compare-col">
          <h4>❌ Naive: <code>fetch().then(r ⇒ r.json())</code></h4>
          <pre className="code small">{`chaosFetch('/api/metrics')
  .then(res => res.json())   // 500? still "succeeds"
  .then(json => setData(json))
  .catch(err => setError(err)) // never fires for 500!`}</pre>
          {/* The naive widget renders data.value off the ERROR body and
              throws during render. A boundary contains the blast here so
              the demo page itself survives — which is its own lesson. */}
          <ErrorBoundary
            label="naive-gotcha"
            fallback={(error, reset) => (
              <div className="boundary-fallback" role="alert">
                <strong>💥 The naive widget CRASHED during render.</strong>
                <p className="small muted">
                  <code>{error.name}: {error.message}</code>
                  <br />
                  The 500 body <code>{'{ error, message }'}</code> was treated as data;{' '}
                  <code>data.value.toLocaleString()</code> exploded. Note the crash happened far
                  from the request that caused it. Without this boundary, the whole app unmounts.
                </p>
                <button className="btn btn-small" onClick={reset}>Remount widget</button>
              </div>
            )}
          >
            <NaiveWidget endpoint={ENDPOINT} />
          </ErrorBoundary>
        </div>

        <div className="compare-col">
          <h4>✅ Professional: <code>handleResponse</code> checks <code>response.ok</code></h4>
          <pre className="code small">{`const res = await chaosFetch('/api/metrics');
if (!res.ok) {            // ok === status 200–299
  // classify: 500 → throw new ServerError(...)
}
return res.json();        // ParseError if body is garbage`}</pre>
          <ResilientWidget endpoint={ENDPOINT} useBreaker={false} />
        </div>
      </div>

      <p className="small muted">
        📌 Why Axios is different: Axios <em>chose</em> to reject on non-2xx (its <code>validateStatus</code> option).
        fetch chose to only reject on transport failure. Neither is wrong — but you must know which contract you're coding against.
      </p>
    </section>
  );
}
