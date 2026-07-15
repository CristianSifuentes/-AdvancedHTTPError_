/**
 * One breaker PER ENDPOINT. A single global breaker would let a broken
 * /api/alerts take /api/users down with it — the opposite of the isolation
 * ("bulkheads") we're after.
 */

import { useSyncExternalStore } from 'react';
import { ENDPOINTS } from '../chaos-api/chaosConfig';
import { CircuitBreaker, type BreakerSnapshot } from './CircuitBreaker';

const breakers = new Map<string, CircuitBreaker>();

export function getBreaker(endpoint: string): CircuitBreaker {
  let breaker = breakers.get(endpoint);
  if (!breaker) {
    breaker = new CircuitBreaker(endpoint, 3, 8000);
    breakers.set(endpoint, breaker);
  }
  return breaker;
}

export function allBreakers(): CircuitBreaker[] {
  return ENDPOINTS.map((e) => getBreaker(e));
}

/** React binding: re-render when a breaker's state changes. */
export function useBreakerSnapshot(endpoint: string): BreakerSnapshot {
  const breaker = getBreaker(endpoint);
  return useSyncExternalStore(
    (cb) => breaker.subscribe(cb),
    () => breaker.getSnapshot(),
  );
}
