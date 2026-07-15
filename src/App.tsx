/**
 * 🛡️ RESILIENCE CONTROL CENTER
 *
 * The app itself practices what it preaches:
 *  • a page-level ErrorBoundary as the last line of defense
 *  • every section wrapped in its own boundary (contained blast radius)
 *  • toasts provided app-wide, offline banner at the top
 */

import { useState } from 'react';
import { ChaosControlPanel } from './chaos-api/ChaosControlPanel';
import { TaxonomyExplorer } from './components/TaxonomyExplorer';
import { FetchGotcha } from './components/FetchGotcha';
import { NaiveSection } from './naive/NaiveSection';
import { HierarchyLab } from './components/HierarchyLab';
import { RetryVisualizer } from './retry/RetryVisualizer';
import { CircuitBreakerDashboard } from './circuit-breaker/CircuitBreakerDashboard';
import { ErrorBoundaryLab } from './components/ErrorBoundaryLab';
import { CommunicationPatterns } from './components/CommunicationPatterns';
import { GracefulDegradation } from './components/GracefulDegradation';
import { ObservabilityPanel } from './observability/ObservabilityPanel';
import { OfflineBanner, OfflineRecovery } from './components/OfflineRecovery';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ToastProvider } from './components/Toast';

const TABS = [
  { id: 'taxonomy', label: '1 · Taxonomy', component: TaxonomyExplorer },
  { id: 'gotcha', label: '2 · fetch Gotcha', component: FetchGotcha },
  { id: 'naive', label: '2a · Naive', component: NaiveSection },
  { id: 'hierarchy', label: '3 · Error Classes', component: HierarchyLab },
  { id: 'retry', label: '4 · Retry Engine', component: RetryVisualizer },
  { id: 'breaker', label: '5 · Circuit Breaker', component: CircuitBreakerDashboard },
  { id: 'boundaries', label: '6 · Boundaries', component: ErrorBoundaryLab },
  { id: 'ux', label: '7 · Communication', component: CommunicationPatterns },
  { id: 'degradation', label: '8 · Degradation', component: GracefulDegradation },
  { id: 'observability', label: '9 · Observability', component: ObservabilityPanel },
  { id: 'offline', label: '10 · Offline', component: OfflineRecovery },
] as const;

type TabId = (typeof TABS)[number]['id'];

export function App() {
  const [tab, setTab] = useState<TabId>('taxonomy');
  const Active = TABS.find((t) => t.id === tab)!.component;

  return (
    <ToastProvider>
      <OfflineBanner />
      <header className="app-header">
        <h1>🛡️ Resilience Control Center</h1>
        <p className="muted">
          HTTP failures are not exceptional — they're Tuesday. This lab reproduces every failure
          mode on demand and shows the fragile vs. the professional response to each.
        </p>
      </header>

      {/* The chaos panel is global: every section consumes its endpoints. */}
      <ChaosControlPanel />

      <nav className="tabs" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            className={tab === t.id ? 'tab tab-active' : 'tab'}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </nav>

      <main>
        {/* Page-level boundary: if a whole section crashes, the header,
            chaos panel, and nav survive — the user can navigate away.
            resetKeys=[tab]: switching tabs auto-clears a crashed section. */}
        <ErrorBoundary
          label="page-level"
          resetKeys={[tab]}
          fallback={(error, reset) => (
            <div className="section-fallback" role="alert">
              <div className="fallback-art">🧯</div>
              <strong>This section crashed — the rest of the app is fine.</strong>
              <p className="small muted">{error.name} caught by the page-level boundary.</p>
              <button className="btn" onClick={reset}>Try again</button>
            </div>
          )}
        >
          <Active />
        </ErrorBoundary>
      </main>

      <footer className="app-footer small muted">
        Companion docs: <code>README.md</code> (theory) · <code>ERROR_HANDLING_CHEATSHEET.md</code> (copy-paste patterns)
      </footer>
    </ToastProvider>
  );
}
