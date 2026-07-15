/**
 * CHAOS CONTROL PANEL — force any endpoint into any failure mode.
 * Set a mode here, then visit any section and watch how the naive vs.
 * resilient implementations respond to the exact same failure.
 */

import { useSyncExternalStore } from 'react';
import { chaosConfig, ENDPOINTS, type FailureMode } from './chaosConfig';

const MODES: { value: FailureMode; label: string }[] = [
  { value: 'ok', label: '✅ 200 OK' },
  { value: 'slow', label: '🐢 Slow (3s, then 200)' },
  { value: 'network', label: '🔌 Network failure' },
  { value: 'timeout', label: '⏱ Timeout (15s)' },
  { value: 'malformed-json', label: '🧨 Malformed JSON (200)' },
  { value: '400', label: '400 Bad Request' },
  { value: '401', label: '401 Unauthorized' },
  { value: '403', label: '403 Forbidden' },
  { value: '404', label: '404 Not Found' },
  { value: '409', label: '409 Conflict' },
  { value: '422', label: '422 Unprocessable' },
  { value: '429', label: '429 Rate Limited (Retry-After: 5)' },
  { value: '500', label: '500 Server Error' },
  { value: '502', label: '502 Bad Gateway' },
  { value: '503', label: '503 Unavailable' },
  { value: '504', label: '504 Gateway Timeout' },
];

export function useChaosVersion() {
  return useSyncExternalStore(chaosConfig.subscribe, chaosConfig.getVersion);
}

export function ChaosControlPanel() {
  useChaosVersion();

  return (
    <div className="panel chaos-panel">
      <div className="panel-header">
        <h3>🧪 Chaos API Control Panel</h3>
        <button className="btn btn-small" onClick={() => chaosConfig.resetAll()}>
          Reset all to 200 OK
        </button>
      </div>
      <p className="muted small">
        Force any endpoint into any failure mode, then reproduce it in the sections below.
        This is fault injection — you don't <em>hope</em> error handling works, you <em>prove</em> it.
      </p>
      <div className="chaos-grid">
        {ENDPOINTS.map((endpoint) => {
          const cfg = chaosConfig.get(endpoint);
          return (
            <label key={endpoint} className="chaos-row">
              <code>{endpoint}</code>
              <select
                value={cfg.mode}
                onChange={(e) => chaosConfig.set(endpoint, e.target.value as FailureMode)}
              >
                {MODES.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
              {cfg.times !== undefined && (
                <span className="tag">next {cfg.times}× then OK</span>
              )}
            </label>
          );
        })}
      </div>
    </div>
  );
}
