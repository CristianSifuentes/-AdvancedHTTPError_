/**
 * SECTION — ERROR TAXONOMY EXPLORER
 * Every failure mode, its blame, its retry decision, its UX — with a
 * Trigger button that reproduces it live through the resilient client and
 * shows the typed error that came out the other end.
 */

import { useState } from 'react';
import { TAXONOMY, type TaxonomyEntry } from '../errors/taxonomy';
import { chaosConfig } from '../chaos-api/chaosConfig';
import { apiGet } from '../resilient/apiClient';
import { AppError } from '../errors/AppError';
import { mapErrorToMessage } from '../errors/errorMapper';

const LAB_ENDPOINT = '/api/flaky';

interface TriggerResult {
  id: string;
  outcome: 'success' | 'error';
  errorClass?: string;
  status?: number;
  userMessage: string;
  tookMs: number;
}

const BLAME_ICON = { client: '🧑‍💻 client', server: '🖥 server', network: '📡 network', unknown: '❓ unknown' } as const;
const RETRY_LABEL = {
  never: '🚫 never',
  backoff: '🔁 with backoff',
  'retry-after': '⏳ after Retry-After',
  'n/a': '—',
} as const;

export function TaxonomyExplorer() {
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<TriggerResult | null>(null);

  async function trigger(entry: TaxonomyEntry) {
    setBusy(entry.id);
    setResult(null);
    // Script the chaos: this failure exactly once, then back to OK —
    // and call through the client with retries/breaker off so you see the
    // RAW classified error, not the healed result.
    chaosConfig.set(LAB_ENDPOINT, entry.id, entry.id === 'slow' || entry.id === 'ok' ? undefined : 1);
    const started = Date.now();
    try {
      await apiGet(LAB_ENDPOINT, {
        useBreaker: false,
        retry: { maxAttempts: 1 },
        timeoutMs: entry.id === 'timeout' ? 4000 : 8000,
      });
      setResult({ id: entry.id, outcome: 'success', userMessage: 'Request succeeded — nothing to handle.', tookMs: Date.now() - started });
    } catch (error) {
      const friendly = mapErrorToMessage(error);
      setResult({
        id: entry.id,
        outcome: 'error',
        errorClass: error instanceof Error ? error.name : 'Unknown',
        status: error instanceof AppError && 'status' in error ? (error as { status: number }).status : undefined,
        userMessage: `${friendly.title} — ${friendly.message}`,
        tookMs: Date.now() - started,
      });
    } finally {
      chaosConfig.set(LAB_ENDPOINT, 'ok');
      setBusy(null);
    }
  }

  return (
    <section className="section">
      <h2>1 · Error Taxonomy Explorer</h2>
      <p className="muted">
        The three questions to answer for ANY failure: <b>whose fault?</b> · <b>retry or not?</b> · <b>what does the user see?</b>{' '}
        Hit <em>Trigger</em> to reproduce each one live through the typed error pipeline.
      </p>

      {result && (
        <div className={`trigger-result ${result.outcome}`} role="status">
          {result.outcome === 'error' ? (
            <>
              <span className="tag">{result.errorClass}{result.status ? ` · ${result.status}` : ''}</span>{' '}
              caught in <b>{result.tookMs}ms</b> → user sees: <em>“{result.userMessage}”</em>
            </>
          ) : (
            <>✅ 200 OK in <b>{result.tookMs}ms</b> — {result.userMessage}</>
          )}
        </div>
      )}

      <div className="table-scroll">
        <table className="taxonomy-table">
          <thead>
            <tr>
              <th>Failure</th>
              <th>Typed as</th>
              <th>What it means</th>
              <th>Blame</th>
              <th>Retry?</th>
              <th>User sees</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {TAXONOMY.map((entry) => (
              <tr key={entry.id}>
                <td><b>{entry.label}</b></td>
                <td><code>{entry.errorClass}</code></td>
                <td className="small">{entry.meaning}</td>
                <td className="nowrap">{BLAME_ICON[entry.blame]}</td>
                <td className="small">
                  <b className="nowrap">{RETRY_LABEL[entry.retry]}</b>
                  <br />
                  {entry.retryWhy}
                </td>
                <td className="small">{entry.userSees}</td>
                <td>
                  <button className="btn btn-small" disabled={busy !== null} onClick={() => void trigger(entry)}>
                    {busy === entry.id ? '…' : 'Trigger'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
