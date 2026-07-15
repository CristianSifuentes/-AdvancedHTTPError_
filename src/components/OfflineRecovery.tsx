/**
 * SECTION — OFFLINE & RECOVERY
 *
 * `navigator.onLine` + the window 'online'/'offline' events give a HINT of
 * connectivity (real browser events are wired in offlineQueue.ts; the
 * toggle below simulates them so the demo works on a connected machine).
 *
 * The pattern: mutations attempted while offline aren't discarded — they
 * queue, the banner reassures ("changes will sync"), and reconnection
 * auto-flushes the queue in order.
 */

import { useState } from 'react';
import { useOfflineQueue, offlineQueue } from '../observability/offlineQueue';
import { apiPost } from '../resilient/apiClient';
import { useToast } from './Toast';

export function OfflineBanner() {
  const { online, queue } = useOfflineQueue();
  if (online) return null;
  return (
    <div className="offline-banner" role="status">
      📴 You're offline — changes will sync when you're back.
      {queue.length > 0 && <b> {queue.length} change{queue.length === 1 ? '' : 's'} queued.</b>}
    </div>
  );
}

export function OfflineRecovery() {
  const { online, queue, flushing, lastFlushResult } = useOfflineQueue();
  const toast = useToast();
  const [note, setNote] = useState('Buy more error budget');
  const [savedCount, setSavedCount] = useState(0);

  async function save() {
    const label = `Save note: “${note}”`;
    const run = async () => {
      await apiPost('/api/save');
      setSavedCount((c) => c + 1);
    };

    if (!online) {
      // Don't even try — queue it and reassure the user their work is safe.
      offlineQueue.enqueue(label, run);
      return;
    }
    try {
      await run();
      toast.push({ tone: 'success', title: 'Saved', message: 'Note synced to the server.' });
    } catch {
      // A NetworkError while "online" (captive portal, flaky wifi) gets the
      // same treatment: queue it for the next reconnect.
      offlineQueue.enqueue(label, run);
      toast.push({ tone: 'warning', title: 'Saved locally', message: 'We’ll sync this when the connection recovers.' });
    }
  }

  return (
    <section className="section">
      <h2>10 · Offline &amp; Recovery</h2>
      <p className="muted">
        Toggle the (simulated) connection, save a few notes while offline, then reconnect and watch
        the queue flush. Real <code>online</code>/<code>offline</code> window events run through the
        exact same code path.
      </p>

      <div className="row">
        <button className={online ? 'btn btn-danger' : 'btn'} onClick={() => offlineQueue.setOnline(!online)}>
          {online ? '📴 Go offline' : '📶 Reconnect'}
        </button>
        <span className="tag">{online ? '🟢 online' : '🔴 offline'}</span>
        {flushing && <span className="tag">⏫ syncing queue…</span>}
        {lastFlushResult && <span className="tag">✅ {lastFlushResult}</span>}
      </div>

      <div className="lab-grid">
        <div className="lab-cell">
          <h4>A mutation that respects connectivity</h4>
          <label className="small">
            Note
            <input className="input" value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <button className="btn btn-small" onClick={() => void save()}>Save note</button>
          <p className="small muted">Synced saves so far: <b>{savedCount}</b></p>
        </div>

        <div className="lab-cell">
          <h4>Mutation queue (flushes FIFO on reconnect)</h4>
          {queue.length === 0 ? (
            <p className="small muted">Queue empty — everything is synced.</p>
          ) : (
            <ul className="crumbs">
              {queue.map((m) => (
                <li key={m.id} className="small">
                  ⏳ {m.label} <span className="muted">({new Date(m.createdAt).toLocaleTimeString()})</span>
                </li>
              ))}
            </ul>
          )}
          <p className="small muted">
            📌 Caveats worth knowing: <code>navigator.onLine === true</code> only means "a network
            interface exists" (captive portals lie), so treat it as a hint. Production queues persist
            to IndexedDB and use idempotency keys so a double flush can't double-apply.
          </p>
        </div>
      </div>
    </section>
  );
}
