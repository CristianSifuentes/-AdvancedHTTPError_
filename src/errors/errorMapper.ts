/**
 * ERROR → MESSAGE MAPPER
 *
 * Failure mode addressed: raw technical errors reaching users' eyes
 * ("TypeError: Failed to fetch", "Unexpected token < in JSON").
 * Cost of not handling it: users are confused and scared, support tickets
 * quote gibberish, and no one knows whether to wait, retry, or log in again.
 *
 * The mapper is the ONE place where any error — typed or unknown — becomes:
 *   • a human message (localizable: swap the strings table per locale)
 *   • a severity (drives inline vs toast vs full-page presentation)
 *   • a recommended action (what the user can actually DO about it)
 *
 * Presentation is chosen by SEVERITY + SCOPE, not by status code:
 *   info/warning + field scope   → inline text next to the input
 *   warning + action scope       → toast with a Retry button
 *   error/critical + section     → full-section fallback with retry
 */

import {
  AppError,
  ForbiddenError,
  HttpError,
  NetworkError,
  NotFoundError,
  ParseError,
  RateLimitError,
  ConflictError,
  ServerError,
  TimeoutError,
  UnauthorizedError,
  ValidationError,
  type ErrorSeverity,
} from './AppError';

export interface UserFacingError {
  title: string;
  message: string;
  severity: ErrorSeverity;
  /** What the UI should offer the user. */
  action: 'retry' | 'wait' | 'login' | 'fix-input' | 'refresh' | 'contact-support' | 'none';
  /** For RateLimitError: when the retry becomes sensible. */
  retryAfterMs?: number;
}

export function mapErrorToMessage(error: unknown): UserFacingError {
  // Order matters: check subclasses BEFORE their parents (RateLimitError
  // before HttpError, etc.) — instanceof matches the whole chain.
  if (error instanceof ValidationError) {
    return {
      title: 'Please check your input',
      message: 'Some fields need attention before we can save.',
      severity: 'info',
      action: 'fix-input',
    };
  }
  if (error instanceof UnauthorizedError) {
    return {
      title: 'Session expired',
      message: 'Please sign in again to continue.',
      severity: 'warning',
      action: 'login',
    };
  }
  if (error instanceof ForbiddenError) {
    return {
      title: 'No access',
      message: "You don't have permission to view this. Ask an admin if you think you should.",
      severity: 'warning',
      action: 'contact-support',
    };
  }
  if (error instanceof NotFoundError) {
    return {
      title: 'Not found',
      message: 'This item no longer exists or the link is outdated.',
      severity: 'info',
      action: 'refresh',
    };
  }
  if (error instanceof ConflictError) {
    return {
      title: 'Out of date',
      message: 'Someone else changed this while you were editing. Refresh and re-apply your changes.',
      severity: 'warning',
      action: 'refresh',
    };
  }
  if (error instanceof RateLimitError) {
    return {
      title: 'Slow down a moment',
      message: 'Too many requests — we’ll retry automatically.',
      severity: 'warning',
      action: 'wait',
      retryAfterMs: error.retryAfterMs,
    };
  }
  if (error instanceof ServerError) {
    return {
      title: 'Service hiccup',
      message: 'Something broke on our side. Your data is safe — try again shortly.',
      severity: 'error',
      action: 'retry',
    };
  }
  if (error instanceof TimeoutError) {
    return {
      title: 'Taking too long',
      message: 'The server is slow to respond. Check your connection or try again.',
      severity: 'error',
      action: 'retry',
    };
  }
  if (error instanceof NetworkError) {
    return {
      title: 'Connection problem',
      message: 'We couldn’t reach the server. Check your internet connection.',
      severity: 'error',
      action: 'retry',
    };
  }
  if (error instanceof ParseError) {
    return {
      title: 'Unexpected response',
      message: 'The server sent something we couldn’t read. We’ve logged it.',
      severity: 'error',
      action: 'retry',
    };
  }
  if (error instanceof HttpError) {
    return {
      title: 'Request failed',
      message: `The request couldn’t be completed (code ${error.status}).`,
      severity: 'error',
      action: 'retry',
    };
  }
  // Unknown/unexpected error — the safety net. NEVER show error.message here:
  // it might contain stack traces, URLs with tokens, or internal hostnames.
  return {
    title: 'Something went wrong',
    message: 'An unexpected error occurred. We’ve been notified.',
    severity: 'critical',
    action: 'contact-support',
  };
}

/** Severity for logging/observability, even for errors users never see. */
export function severityOf(error: unknown): ErrorSeverity {
  if (error instanceof AppError) {
    if (error instanceof ValidationError || error instanceof NotFoundError) return 'info';
    if (error.blame === 'client') return 'warning';
    return 'error';
  }
  return 'critical';
}
