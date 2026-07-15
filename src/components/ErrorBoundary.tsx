/**
 * ERROR BOUNDARY — React's safety net for RENDER-TIME crashes.
 *
 * What it CATCHES: errors thrown during render, in lifecycle methods, and
 * in constructors of anything below it in the tree.
 *
 * What it does NOT catch (memorize this list — it's an interview staple):
 *   • async errors — a rejected fetch promise never passes through render
 *   • event handlers — onClick throwing goes to window.onerror, not here
 *   • setTimeout / setInterval callbacks
 *   • server-side rendering errors
 *   • errors thrown inside the boundary component ITSELF
 *
 * So boundaries and request-error handling are COMPLEMENTARY, not
 * alternatives: requests produce error STATE (caught in the data layer),
 * boundaries catch rendering BUGS. The "bridge" pattern connects them when
 * you want one fallback for both: store the async error in state, then
 * `throw` it during render — now the boundary sees it. (React Query's
 * `throwOnError` and react-error-boundary's `useErrorHandler` do exactly
 * this.)
 *
 * Failure mode addressed: one component's rendering bug unmounting the
 * ENTIRE React tree (React 16+ unmounts everything if nothing catches).
 * Cost of not handling it: a null field in one widget white-screens the app.
 */

import { Component, type ErrorInfo, type ReactNode } from 'react';
import { observability } from '../observability/errorLog';

interface Props {
  children: ReactNode;
  /** Rendered instead of children after a crash. */
  fallback?: (error: Error, reset: () => void) => ReactNode;
  /**
   * Reset keys: when any of these values change, the boundary auto-resets.
   * Lets "retry" live OUTSIDE the boundary — e.g. changing a userId prop
   * should give the subtree a fresh chance instead of a stale error screen.
   */
  resetKeys?: unknown[];
  /** Label for logs, so you know WHICH boundary fired. */
  label?: string;
}

interface State {
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    // Phase 1 (render phase, must be pure): swap to fallback UI.
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // Phase 2 (commit phase, side effects OK): report to observability.
    // A boundary firing is ALWAYS worth logging — it's a bug, not an
    // expected error like a 404.
    observability.addBreadcrumb('lifecycle', `ErrorBoundary "${this.props.label ?? 'unnamed'}" caught render error`);
    observability.captureError(error);
    void info; // real tools also send info.componentStack
  }

  componentDidUpdate(prevProps: Props) {
    // Auto-reset when resetKeys change (same contract as react-error-boundary).
    if (
      this.state.error !== null &&
      this.props.resetKeys &&
      prevProps.resetKeys &&
      (this.props.resetKeys.length !== prevProps.resetKeys.length ||
        this.props.resetKeys.some((k, i) => !Object.is(k, prevProps.resetKeys![i])))
    ) {
      this.reset();
    }
  }

  reset = () => {
    // Clearing the error re-renders children from scratch — a re-MOUNT of
    // the failed subtree, giving it a clean slate of state.
    this.setState({ error: null });
  };

  render() {
    const { error } = this.state;
    if (error !== null) {
      if (this.props.fallback) return this.props.fallback(error, this.reset);
      return (
        <div className="boundary-fallback" role="alert">
          <strong>⚠ This section crashed.</strong>
          <p className="muted small">{error.name}: rendering failed. The rest of the page is unaffected.</p>
          <button className="btn" onClick={this.reset}>Try again</button>
        </div>
      );
    }
    return this.props.children;
  }
}
