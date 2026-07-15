/**
 * SECTION — RETRY ENGINE VISUALIZER
 *
 * Watch retryWithBackoff work in real time:
 *   • "Fail 2× then succeed" → attempt, wait (backoff+jitter), attempt,
 *     wait, attempt → success. The user never saw an error.
 *   • Jitter toggle → run it twice with jitter OFF and the waits are
 *     identical every time — imagine 10,000 clients doing that in sync
 *     (the thundering herd). With jitter ON the delays scatter.
 *   • 400 scenario → the engine refuses to retry: `error.retryable` is
 *     false. Retrying a request the server called malformed is pure waste.
 */

import { useRef, useState } from 'react';
import { chaosConfig } from '../chaos-api/chaosConfig';
import { apiGet } from '../resilient/apiClient';
import type { RetryEvent } from './retryWithBackoff';

const ENDPOINT = '/api/flaky';

interface TimelineEntry {
  id: number;
  atMs: number;
  text: string;
  tone: 'attempt' | 'wait' | 'success' | 'failure' | 'stop';
}

export function RetryVisualizer() {
  const [timeline, setTimeline] = useState<TimelineEntry[]>([]);
  const [jitter, setJitter] = useState(true);
  const [running, setRunning] = useState(false);
  const startRef = useRef(0);
  const idRef = useRef(1);

  function push(text: string, tone: TimelineEntry['tone']) {
    setTimeline((t) => [...t, { id: idRef.current++, atMs: Date.now() - startRef.current, text, tone }]);
  }

  function onEvent(e: RetryEvent) {
    switch (e.phase) {
      case 'attempt':
        push(`Attempt ${e.attempt} → sending request…`, 'attempt');
        break;
      case 'failure':
        push(`Attempt ${e.attempt} ✗ failed: ${e.error instanceof Error ? e.error.name : 'error'}`, 'failure');
        break;
      case 'waiting':
        push(`Backoff: waiting ${(e.delayMs! / 1000).toFixed(2)}s ${jitter ? '(exponential + jitter)' : '(exponential, NO jitter — every client waits exactly this)'}`, 'wait');
        break;
      case 'success':
        push(`Attempt ${e.attempt} ✓ SUCCESS — the user never saw a single error`, 'success');
        break;
      case 'not-retryable':
        push(`STOP: ${e.error instanceof Error ? e.error.name : 'error'} is not retryable (4xx = the request is wrong; identical bytes fail identically)`, 'stop');
        break;
      case 'giving-up':
        push(`Retry budget exhausted after ${e.attempt} attempts — surface the error`, 'stop');
        break;
    }
  }

  async function run(scenario: 'transient' | 'bad-request') {
    setRunning(true);
    setTimeline([]);
    startRef.current = Date.now();
    idRef.current = 1;

    if (scenario === 'transient') {
      // Fail exactly twice with 503, then the "server recovers".
      chaosConfig.set(ENDPOINT, '503', 2);
    } else {
      chaosConfig.set(ENDPOINT, '400', 1);
    }

    try {
      await apiGet(ENDPOINT, {
        useBreaker: false,
        retry: { maxAttempts: 4, baseDelayMs: 1000, jitter, onEvent },
      });
    } catch {
      /* the timeline already tells the story */
    } finally {
      chaosConfig.set(ENDPOINT, 'ok');
      setRunning(false);
    }
  }

  return (
    <section className="section">
      <h2>4 · Retry Engine Visualizer</h2>
      <p className="muted">
        Exponential backoff (1s → 2s → 4s, capped) heals transient failures invisibly.
        Jitter randomizes each wait so a thousand failing clients don't retry in lockstep and
        re-crush the recovering server — the <b>thundering herd</b>.
      </p>
      <div className="row">
        <button className="btn" disabled={running} onClick={() => void run('transient')}>
          ▶ Fail 2× (503) then succeed
        </button>
        <button className="btn btn-danger" disabled={running} onClick={() => void run('bad-request')}>
          ▶ 400 Bad Request (watch it NOT retry)
        </button>
        <label className="row small">
          <input type="checkbox" checked={jitter} onChange={(e) => setJitter(e.target.checked)} />
          jitter {jitter ? 'ON (full jitter: random(0, backoff))' : 'OFF (synchronized herds!)'}
        </label>
      </div>

      <ol className="timeline">
        {timeline.length === 0 && <li className="muted small">Run a scenario to see the timeline.</li>}
        {timeline.map((e) => (
          <li key={e.id} className={`timeline-${e.tone}`}>
            <span className="timeline-time">t+{(e.atMs / 1000).toFixed(2)}s</span> {e.text}
          </li>
        ))}
      </ol>

      <p className="small muted">
        📌 Retry budget: <code>maxAttempts: 4</code> caps total added latency and traffic amplification.
        Retries compound across service hops — 3 retries at 3 layers = up to 27× traffic on the bottom service.
      </p>
    </section>
  );
}
