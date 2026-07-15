/**
 * THE NAIVE WIDGET — how most fetch code is actually written. Every line
 * here is a real production bug you will find in the wild.
 *
 * Bug inventory:
 *  1. No `response.ok` check → a 500 sails straight into response.json().
 *     fetch does NOT reject on HTTP errors, so `.catch` never fires for
 *     them; the "error handling" below is dead code for 4xx/5xx.
 *  2. `data.value.toLocaleString()` on an error body → TypeError during
 *     render → without a boundary this unmounts the WHOLE app.
 *  3. No timeout → the 'timeout' chaos mode leaves a spinner for 15s.
 *  4. Generic "Something went wrong" for the rare cases .catch DOES fire —
 *     and it leaks `err.message` ("Failed to fetch") to the user.
 *  5. No retry, no differentiation: a 401 (go log in) and a 503 (wait)
 *     get identical treatment: none.
 */

import { useCallback, useEffect, useState } from 'react';
import { chaosFetch } from '../chaos-api/chaosFetch';

interface WidgetData {
  title: string;
  value: number;
  trend: string;
  updatedAt: string;
}

export function NaiveWidget({ endpoint }: { endpoint: string }) {
  const [data, setData] = useState<WidgetData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    setData(null);
    // ❌ The classic. Looks reasonable. Is broken.
    chaosFetch(endpoint)
      .then((res) => res.json()) // ← 500? Still parses the ERROR body as data.
      .then((json) => setData(json))
      .catch((err) => setError(err.message)) // ← only fires on network/parse
      .finally(() => setLoading(false));
  }, [endpoint]);

  useEffect(() => {
    load();
  }, [load]);

  if (loading) return <div className="widget widget-naive"><div className="spinner" /> Loading…</div>;
  // Technical message leaked straight to the user:
  if (error) return <div className="widget widget-naive widget-error">Something went wrong: {error}</div>;

  // ❌ On a 500, `data` is { error: "...", message: "..." } — no `value`
  // field. The next line THROWS during render. That's the crash you'll see
  // caught (or not) in the Error Boundary Lab.
  return (
    <div className="widget widget-naive">
      <h4>{data!.title}</h4>
      <div className="widget-value">{data!.value.toLocaleString()}</div>
      <span className="small muted">trend {data!.trend}</span>
      <button className="btn btn-small" onClick={load}>Reload</button>
    </div>
  );
}
