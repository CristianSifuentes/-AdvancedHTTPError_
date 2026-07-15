/**
 * THE RESILIENT WIDGET — same feature as NaiveWidget, same chaos, but every
 * failure becomes a designed experience:
 *
 *  • apiGet routes through timeout → typed errors → retries → breaker.
 *  • The caught error is a CLASS, so the fallback can be specific:
 *    mapErrorToMessage gives a human title/message/action per error type.
 *  • Its own compact fallback: THIS widget failing never touches siblings
 *    (graceful degradation — see the Degradation demo).
 *  • AbortController on unmount (from the previous lab): no setState on
 *    unmounted components, no wasted requests.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet } from './apiClient';
import { mapErrorToMessage, type UserFacingError } from '../errors/errorMapper';
import { CircuitOpenError } from '../circuit-breaker/CircuitBreaker';

interface WidgetData {
  title: string;
  value: number;
  trend: string;
  updatedAt: string;
}

type WidgetState =
  | { status: 'loading' }
  | { status: 'success'; data: WidgetData }
  | { status: 'error'; friendly: UserFacingError; errorClass: string };

export function ResilientWidget({ endpoint, useBreaker = true }: { endpoint: string; useBreaker?: boolean }) {
  const [state, setState] = useState<WidgetState>({ status: 'loading' });
  const abortRef = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    abortRef.current?.abort(); // cancel any in-flight request first
    const controller = new AbortController();
    abortRef.current = controller;
    setState({ status: 'loading' });
    try {
      const data = await apiGet<WidgetData>(endpoint, { signal: controller.signal, useBreaker });
      if (!controller.signal.aborted) setState({ status: 'success', data });
    } catch (error) {
      if (controller.signal.aborted) return; // unmounted / superseded — stay silent
      if (error instanceof CircuitOpenError) {
        setState({
          status: 'error',
          errorClass: 'CircuitOpenError',
          friendly: {
            title: 'Service unavailable',
            message: 'This service is having sustained problems. We stopped calling it to let it recover.',
            severity: 'error',
            action: 'wait',
          },
        });
        return;
      }
      setState({ status: 'error', friendly: mapErrorToMessage(error), errorClass: error instanceof Error ? error.name : 'Unknown' });
    }
  }, [endpoint, useBreaker]);

  useEffect(() => {
    void load();
    return () => abortRef.current?.abort();
  }, [load]);

  if (state.status === 'loading') {
    return <div className="widget widget-resilient"><div className="spinner" /> Loading…</div>;
  }

  if (state.status === 'error') {
    // Compact, widget-scoped fallback: human words + a way forward.
    return (
      <div className="widget widget-resilient widget-fallback" role="alert">
        <strong>{state.friendly.title}</strong>
        <p className="small muted">{state.friendly.message}</p>
        <div className="row">
          <button className="btn btn-small" onClick={() => void load()}>Try again</button>
          <span className="tag small">{state.errorClass}</span>
        </div>
      </div>
    );
  }

  return (
    <div className="widget widget-resilient">
      <h4>{state.data.title}</h4>
      <div className="widget-value">{state.data.value.toLocaleString()}</div>
      <span className="small muted">trend {state.data.trend}</span>
      <button className="btn btn-small" onClick={() => void load()}>Reload</button>
    </div>
  );
}
