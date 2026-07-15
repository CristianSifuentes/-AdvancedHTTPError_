/**
 * CIRCUIT BREAKER — stop hammering a dying server.
 *
 * Failure mode addressed: an endpoint is DOWN (not blipping — down), and
 * every user action still fires a doomed request that waits out its full
 * timeout before failing.
 * Cost of not handling it: (1) users wait seconds to learn what you already
 * knew instantly; (2) your retry traffic actively prevents the struggling
 * service from recovering; (3) threads/sockets pile up on a dead upstream.
 *
 * Retries handle TRANSIENT failures; the breaker handles SUSTAINED ones.
 * They compose: breaker outside, retries inside — when the breaker is open,
 * there is nothing to retry, calls fail in ~0ms.
 *
 * The state machine (same as Netflix Hystrix / Polly / resilience4j):
 *
 *          failures ≥ threshold                cooldown elapsed
 *   CLOSED ────────────────────► OPEN ────────────────────► HALF-OPEN
 *     ▲  (traffic flows,          (ALL calls rejected        (exactly ONE
 *     │   failures counted)        instantly, no network)     probe allowed)
 *     │                                                          │    │
 *     └────────────── probe succeeds ────────────────────────────┘    │
 *                     probe fails → back to OPEN ◄────────────────────┘
 */

export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

/** Thrown when the circuit rejects a call without touching the network. */
export class CircuitOpenError extends Error {
  constructor(
    public readonly endpoint: string,
    public readonly remainingCooldownMs: number,
  ) {
    super(`Circuit for ${endpoint} is OPEN — failing fast (retry in ~${Math.ceil(remainingCooldownMs / 1000)}s)`);
    this.name = 'CircuitOpenError';
  }
}

export interface BreakerSnapshot {
  state: CircuitState;
  consecutiveFailures: number;
  failureThreshold: number;
  /** ms until the OPEN circuit transitions to HALF_OPEN (0 if not open). */
  remainingCooldownMs: number;
  /** How many network calls the breaker prevented while open. */
  rejectedCount: number;
  totalCalls: number;
}

export class CircuitBreaker {
  private state: CircuitState = 'CLOSED';
  private consecutiveFailures = 0;
  private openedAt = 0;
  private rejectedCount = 0;
  private totalCalls = 0;
  private probeInFlight = false;
  private listeners = new Set<() => void>();
  private snapshot: BreakerSnapshot;

  constructor(
    public readonly endpoint: string,
    private readonly failureThreshold = 3,
    private readonly cooldownMs = 8000,
  ) {
    this.snapshot = this.computeSnapshot();
  }

  async execute<T>(fn: () => Promise<T>): Promise<T> {
    this.totalCalls++;

    if (this.state === 'OPEN') {
      const remaining = this.openedAt + this.cooldownMs - Date.now();
      if (remaining > 0) {
        // Fail fast: no network, no timeout wait, instant answer.
        this.rejectedCount++;
        this.emit();
        throw new CircuitOpenError(this.endpoint, remaining);
      }
      // Cooldown elapsed → allow exactly one probe through.
      this.transition('HALF_OPEN');
    }

    if (this.state === 'HALF_OPEN') {
      if (this.probeInFlight) {
        // Only ONE probe tests the water; everyone else still fails fast.
        this.rejectedCount++;
        this.emit();
        throw new CircuitOpenError(this.endpoint, 0);
      }
      this.probeInFlight = true;
    }

    try {
      const result = await fn();
      // Success: a HALF_OPEN probe (or any CLOSED success) heals the circuit.
      this.consecutiveFailures = 0;
      this.probeInFlight = false;
      this.transition('CLOSED');
      return result;
    } catch (error) {
      this.probeInFlight = false;
      if (this.state === 'HALF_OPEN') {
        // The probe failed — the service is still sick. Re-open, restart cooldown.
        this.openedAt = Date.now();
        this.transition('OPEN');
      } else {
        this.consecutiveFailures++;
        if (this.consecutiveFailures >= this.failureThreshold) {
          this.openedAt = Date.now();
          this.transition('OPEN');
        } else {
          this.emit();
        }
      }
      throw error;
    }
  }

  reset() {
    this.state = 'CLOSED';
    this.consecutiveFailures = 0;
    this.rejectedCount = 0;
    this.totalCalls = 0;
    this.probeInFlight = false;
    this.emit();
  }

  getSnapshot(): BreakerSnapshot {
    // Refresh the cached snapshot only when the countdown value changes,
    // keeping useSyncExternalStore referentially stable between changes.
    const fresh = this.computeSnapshot();
    const s = this.snapshot;
    if (
      fresh.state !== s.state ||
      fresh.consecutiveFailures !== s.consecutiveFailures ||
      fresh.remainingCooldownMs !== s.remainingCooldownMs ||
      fresh.rejectedCount !== s.rejectedCount ||
      fresh.totalCalls !== s.totalCalls
    ) {
      this.snapshot = fresh;
    }
    return this.snapshot;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private computeSnapshot(): BreakerSnapshot {
    return {
      state: this.state,
      consecutiveFailures: this.consecutiveFailures,
      failureThreshold: this.failureThreshold,
      remainingCooldownMs:
        this.state === 'OPEN'
          ? Math.max(0, Math.ceil((this.openedAt + this.cooldownMs - Date.now()) / 1000) * 1000)
          : 0,
      rejectedCount: this.rejectedCount,
      totalCalls: this.totalCalls,
    };
  }

  private transition(next: CircuitState) {
    this.state = next;
    this.emit();
  }

  private emit() {
    this.listeners.forEach((l) => l());
  }
}
