/**
 * OFFLINE DETECTION & MUTATION QUEUE
 *
 * Failure mode addressed: the user is on a train; every save fails with a
 * NetworkError and their work evaporates.
 * Cost of not handling it: data loss, rage, one-star reviews.
 *
 * The pattern:
 *  1. Detect connectivity with `navigator.onLine` + the online/offline
 *     events. (Caveat: onLine=true only means "there is a network
 *     interface" — a captive portal still breaks you. Treat it as a HINT;
 *     the real truth is whether requests succeed.)
 *  2. When a MUTATION fails with a NetworkError (or we're offline), don't
 *     discard it — queue it.
 *  3. On reconnect, flush the queue in order.
 *
 * Production versions persist the queue (IndexedDB/localStorage) so it
 * survives reloads, and attach idempotency keys so a flush retried twice
 * doesn't double-apply. Only MUTATIONS queue — stale reads just refetch.
 */

import { useSyncExternalStore } from 'react';
import { observability } from './errorLog';

export interface QueuedMutation {
  id: string;
  label: string;
  createdAt: number;
  run: () => Promise<unknown>;
}

interface QueueState {
  online: boolean;
  queue: QueuedMutation[];
  flushing: boolean;
  lastFlushResult?: string;
}

let state: QueueState = {
  online: typeof navigator === 'undefined' ? true : navigator.onLine,
  queue: [],
  flushing: false,
};

const listeners = new Set<() => void>();
function emit() {
  state = { ...state };
  listeners.forEach((l) => l());
}

async function flush() {
  if (state.flushing || state.queue.length === 0 || !state.online) return;
  state.flushing = true;
  emit();
  let flushed = 0;
  // Flush in FIFO order — mutations often depend on earlier ones.
  while (state.queue.length > 0 && state.online) {
    const next = state.queue[0];
    try {
      await next.run();
      state.queue = state.queue.slice(1);
      flushed++;
      emit();
    } catch {
      // Still failing (maybe a captive portal). Stop; retry on next event.
      break;
    }
  }
  state.flushing = false;
  state.lastFlushResult = flushed > 0 ? `Synced ${flushed} queued change${flushed === 1 ? '' : 's'}` : undefined;
  emit();
}

export const offlineQueue = {
  enqueue(label: string, run: () => Promise<unknown>) {
    state.queue = [
      ...state.queue,
      { id: Math.random().toString(36).slice(2), label, createdAt: Date.now(), run },
    ];
    observability.addBreadcrumb('lifecycle', `Queued offline mutation: ${label}`);
    emit();
    void flush(); // in case we're actually online
  },

  /** Manual override for the demo — simulates the OS events. */
  setOnline(online: boolean) {
    state.online = online;
    observability.addBreadcrumb('lifecycle', online ? 'Went online' : 'Went offline');
    emit();
    if (online) void flush();
  },

  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },

  getSnapshot(): QueueState {
    return state;
  },
};

// Wire up the REAL browser events. The demo toggle and real connectivity
// changes flow through the same code path.
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => offlineQueue.setOnline(true));
  window.addEventListener('offline', () => offlineQueue.setOnline(false));
}

export function useOfflineQueue(): QueueState {
  return useSyncExternalStore(offlineQueue.subscribe, offlineQueue.getSnapshot);
}
