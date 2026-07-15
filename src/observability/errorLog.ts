/**
 * OBSERVABILITY SIMULATION — a miniature Sentry.
 *
 * Failure mode addressed: errors happening in production that nobody knows
 * about until users complain on Twitter.
 * Cost of not handling it: `console.log` is NOT monitoring — it dies with
 * the tab, on the user's machine, unaggregated, unalerted, invisible to you.
 *
 * What real error monitoring captures (and this simulates):
 *
 *  • FINGERPRINT — a stable hash of (error class + endpoint + status) so
 *    10,000 occurrences of the same bug become ONE issue with a count,
 *    not 10,000 rows. Grouping is what makes triage possible.
 *  • BREADCRUMBS — the last N user actions / requests before the error.
 *    "It crashed" is useless; "clicked Save, POST /api/save → 409, retried,
 *    crashed" is a reproduction recipe.
 *  • CONTEXT — endpoint, severity, timestamps, occurrence counts. Real tools
 *    add release version, browser, user id, feature flags.
 *
 * Real tools additionally do: source-mapped stack traces, alert rules,
 * regression detection ("came back in release 2.3"), session replay.
 */

import { useSyncExternalStore } from 'react';
import { AppError, HttpError } from '../errors/AppError';
import { severityOf } from '../errors/errorMapper';
import type { ErrorSeverity } from '../errors/AppError';

export interface Breadcrumb {
  timestamp: number;
  category: 'ui' | 'http' | 'lifecycle';
  message: string;
}

export interface CapturedError {
  fingerprint: string;
  errorClass: string;
  message: string;
  endpoint?: string;
  status?: number;
  severity: ErrorSeverity;
  count: number;
  firstSeen: number;
  lastSeen: number;
  /** Snapshot of the breadcrumb trail at FIRST occurrence. */
  breadcrumbs: Breadcrumb[];
}

const MAX_BREADCRUMBS = 12;

interface Store {
  errors: CapturedError[];
  breadcrumbs: Breadcrumb[];
}

let store: Store = { errors: [], breadcrumbs: [] };
const listeners = new Set<() => void>();

function emit() {
  store = { ...store }; // new reference for useSyncExternalStore
  listeners.forEach((l) => l());
}

/**
 * Fingerprinting: identical failures must group together. We key on WHAT
 * failed and WHERE — never on the message text (messages contain variable
 * parts like ids and timestamps that would explode one issue into thousands).
 */
function fingerprintOf(error: unknown): string {
  if (error instanceof HttpError) return `${error.name}:${error.status}:${error.endpoint ?? '?'}`;
  if (error instanceof AppError) return `${error.name}:${error.endpoint ?? '?'}`;
  if (error instanceof Error) return `${error.name}:${error.message.slice(0, 40)}`;
  return `unknown:${String(error).slice(0, 40)}`;
}

export const observability = {
  addBreadcrumb(category: Breadcrumb['category'], message: string) {
    store.breadcrumbs = [
      ...store.breadcrumbs.slice(-(MAX_BREADCRUMBS - 1)),
      { timestamp: Date.now(), category, message },
    ];
    emit();
  },

  captureError(error: unknown) {
    const fingerprint = fingerprintOf(error);
    const existing = store.errors.find((e) => e.fingerprint === fingerprint);
    if (existing) {
      // Same issue again → bump the count, don't create a new row.
      existing.count++;
      existing.lastSeen = Date.now();
      store.errors = [...store.errors];
    } else {
      store.errors = [
        {
          fingerprint,
          errorClass: error instanceof Error ? error.name : 'UnknownError',
          message: error instanceof Error ? error.message : String(error),
          endpoint: error instanceof AppError ? error.endpoint : undefined,
          status: error instanceof HttpError ? error.status : undefined,
          severity: severityOf(error),
          count: 1,
          firstSeen: Date.now(),
          lastSeen: Date.now(),
          breadcrumbs: [...store.breadcrumbs],
        },
        ...store.errors,
      ];
    }
    emit();
  },

  clear() {
    store = { errors: [], breadcrumbs: [] };
    emit();
  },

  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },

  getSnapshot(): Store {
    return store;
  },
};

export function useObservability(): Store {
  return useSyncExternalStore(observability.subscribe, observability.getSnapshot);
}
