/**
 * SECTION — USER COMMUNICATION DECISION TREE
 *
 * Same failure machinery, three presentations. The rule of thumb:
 *
 *   SCOPE of the damage      →  CHANNEL
 *   one field is wrong       →  inline message under that field (422)
 *   one action failed, page
 *   still valid              →  toast with a Retry action (transient save)
 *   a whole section's data
 *   is gone                  →  full-section fallback + illustration + retry
 *   the timing is wrong      →  toast with a countdown (429 Retry-After)
 *
 * Anti-patterns this prevents: modal for a typo'd email; a toast that
 * fades away carrying the only explanation of an empty page; raw
 * "TypeError: Failed to fetch" anywhere at all.
 */

import { useState } from 'react';
import { chaosConfig } from '../chaos-api/chaosConfig';
import { apiPost, apiGet } from '../resilient/apiClient';
import { RateLimitError, ValidationError } from '../errors/AppError';
import { mapErrorToMessage } from '../errors/errorMapper';
import { useToast } from './Toast';

export function CommunicationPatterns() {
  return (
    <section className="section">
      <h2>7 · User Communication Decision Tree</h2>
      <p className="muted">
        The channel is chosen by <b>scope + severity</b>, not by status code:
        field-scoped → inline · action-scoped → toast · section-scoped → full fallback ·
        timing-scoped → countdown toast.
      </p>
      <div className="lab-grid">
        <InlineValidationDemo />
        <ToastRetryDemo />
        <RateLimitToastDemo />
        <SectionFallbackDemo />
      </div>
    </section>
  );
}

/* 422 → inline, under the input. The page is fine; ONE FIELD is wrong. */
function InlineValidationDemo() {
  const [email, setEmail] = useState('not-an-email');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit() {
    setSaving(true);
    setFieldError(null);
    chaosConfig.set('/api/save', '422', 1);
    try {
      await apiPost('/api/save');
    } catch (err) {
      if (err instanceof ValidationError) {
        // Real APIs return err.fieldErrors; we synthesize the mapping here.
        setFieldError(err.fieldErrors['email'] ?? 'Please enter a valid email address.');
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="lab-cell">
      <h4>422 → inline field error</h4>
      <label className="small">
        Email
        <input
          className={fieldError ? 'input input-invalid' : 'input'}
          value={email}
          onChange={(e) => { setEmail(e.target.value); setFieldError(null); }}
          aria-invalid={fieldError !== null}
        />
      </label>
      {fieldError && <p className="field-error small" role="alert">⚠ {fieldError}</p>}
      <button className="btn btn-small" disabled={saving} onClick={() => void submit()}>
        {saving ? 'Saving…' : 'Save (server rejects with 422)'}
      </button>
      <p className="small muted">Never retry a 422 — the user must change the input. The error lives exactly where the fix happens.</p>
    </div>
  );
}

/* Transient save failure → toast with Retry. Page content is still valid. */
function ToastRetryDemo() {
  const toast = useToast();
  const [saving, setSaving] = useState(false);

  async function save(healed: boolean) {
    setSaving(true);
    chaosConfig.set('/api/save', healed ? 'ok' : '503', healed ? undefined : 1);
    try {
      await apiPost('/api/save');
      toast.push({ tone: 'success', title: 'Saved', message: 'Your changes are safe.' });
    } catch (err) {
      const friendly = mapErrorToMessage(err);
      toast.push({
        tone: 'error',
        title: friendly.title,
        message: `${friendly.message} Your work is still here.`,
        actionLabel: 'Retry',
        onAction: () => void save(true), // demo: the retry succeeds
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="lab-cell">
      <h4>Transient save failure → toast + retry</h4>
      <button className="btn btn-small" disabled={saving} onClick={() => void save(false)}>
        {saving ? 'Saving…' : 'Save (server 503s once)'}
      </button>
      <p className="small muted">
        The document on screen is still valid — replacing the page would be overkill.
        A toast reports the failed ACTION and offers the fix. Crucially: the user's input is not lost.
      </p>
    </div>
  );
}

/* 429 → toast with live countdown from Retry-After. */
function RateLimitToastDemo() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  async function hammer() {
    setBusy(true);
    chaosConfig.set('/api/save', '429', 1);
    try {
      await apiPost('/api/save');
    } catch (err) {
      if (err instanceof RateLimitError) {
        toast.push({
          tone: 'warning',
          title: 'Slow down a moment',
          message: 'Too many requests.',
          countdownMs: err.retryAfterMs ?? 3000, // ← straight from Retry-After
        });
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="lab-cell">
      <h4>429 → countdown toast (Retry-After)</h4>
      <button className="btn btn-small" disabled={busy} onClick={() => void hammer()}>
        Trigger a 429
      </button>
      <p className="small muted">
        The server SAID when to come back (<code>Retry-After: 5</code>). Show the countdown —
        a ticking number is calming; an unexplained failure is not.
      </p>
    </div>
  );
}

/* Critical data load failure → the section itself becomes the message. */
function SectionFallbackDemo() {
  const [state, setState] = useState<'idle' | 'loading' | 'error' | 'success'>('idle');

  async function load(fail: boolean) {
    setState('loading');
    chaosConfig.set('/api/orders', fail ? '500' : 'ok', fail ? 3 : undefined);
    try {
      await apiGet('/api/orders', { useBreaker: false, retry: { maxAttempts: 2, baseDelayMs: 400 } });
      setState('success');
    } catch {
      setState('error');
    } finally {
      chaosConfig.set('/api/orders', 'ok');
    }
  }

  return (
    <div className="lab-cell">
      <h4>Critical load failure → full-section fallback</h4>
      {state === 'error' ? (
        <div className="section-fallback" role="alert">
          <div className="fallback-art">🛰️</div>
          <strong>We couldn't load your orders</strong>
          <p className="small muted">Something broke on our side. Your data is safe — try again shortly.</p>
          <button className="btn btn-small" onClick={() => void load(false)}>Try again</button>
        </div>
      ) : (
        <div className="widget">
          {state === 'loading' && <><div className="spinner" /> Loading orders…</>}
          {state === 'success' && <p className="small">📦 Orders loaded fine.</p>}
          {state === 'idle' && <p className="small muted">The main content of this section IS the data — if it can't load, the section becomes the message.</p>}
          <button className="btn btn-small" disabled={state === 'loading'} onClick={() => void load(true)}>
            Load orders (server dead)
          </button>
        </div>
      )}
      <p className="small muted">A toast would vanish and leave a blank section. Here the fallback occupies the empty space and owns the recovery.</p>
    </div>
  );
}
