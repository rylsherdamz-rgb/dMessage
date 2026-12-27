/**
 * Abuse protection for the gasless relayer.
 *
 * The relayer pays real XLM, so an open endpoint with no limits is a
 * direct path to draining the sponsor wallet. This module enforces, per UTC day:
 *
 *  - a per-address cap on total sponsored actions,
 *  - a per-address cap on registrations (registration is the cheapest action to
 *    spam from fresh keypairs),
 *  - a per-transaction maximum fee (so one call can't burn a huge amount),
 *  - a global daily XLM spend ceiling (a hard stop for the whole relayer).
 *
 * State is in-memory: it is best-effort and resets on redeploy / cold start, and
 * is NOT shared across multiple serverless instances. For a multi-instance
 * production deployment, back `reserve`/`release` with a shared store
 * (e.g. Vercel KV / Upstash Redis) — the function boundaries here are designed to
 * make that swap straightforward.
 */

const STROOPS_PER_XLM = 10_000_000;

function intFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function stroopsFromXlmEnv(name: string, fallbackXlm: number): number {
  const raw = process.env[name];
  const xlm = raw !== undefined && Number.isFinite(Number(raw)) ? Number(raw) : fallbackXlm;
  return Math.round(xlm * STROOPS_PER_XLM);
}

/** Limits are read lazily so env changes are picked up without a rebuild. */
export function getLimits() {
  return {
    maxActionsPerAddress: intFromEnv('RELAY_MAX_ACTIONS_PER_ADDRESS_PER_DAY', 30),
    maxRegistrationsPerAddress: intFromEnv('RELAY_MAX_REGISTRATIONS_PER_ADDRESS_PER_DAY', 3),
    maxFeePerTxStroops: stroopsFromXlmEnv('RELAY_MAX_FEE_PER_TX_XLM', 0.5),
    dailyCapStroops: stroopsFromXlmEnv('RELAY_DAILY_XLM_CAP', 50),
  };
}

interface DayState {
  day: string;
  totalFeeStroops: number;
  actionsByAddress: Map<string, number>;
  registrationsByAddress: Map<string, number>;
}

let state: DayState | null = null;

function utcDay(): string {
  return new Date().toISOString().slice(0, 10); // YYYY-MM-DD (UTC)
}

function currentState(): DayState {
  const day = utcDay();
  if (!state || state.day !== day) {
    state = {
      day,
      totalFeeStroops: 0,
      actionsByAddress: new Map(),
      registrationsByAddress: new Map(),
    };
  }
  return state;
}

export interface GuardInput {
  /** The user (caller/sender) address being sponsored. */
  caller: string;
  /** Contract method name, e.g. "register_user_sponsored". */
  method: string;
  /** The transaction's max fee in stroops. */
  feeStroops: number;
}

export interface GuardDecision {
  ok: boolean;
  /** HTTP status to return when not ok. */
  status?: number;
  reason?: string;
}

/**
 * Checks a sponsored transaction against every limit and, if allowed, counts it
 * immediately. Check and count happen in one synchronous step, so concurrent
 * requests cannot all pass the same check and overshoot the cap. Call
 * {@link release} if the network rejects the transaction before inclusion.
 */
export function reserve(input: GuardInput): GuardDecision {
  const decision = check(input);
  if (decision.ok) apply(input, 1);
  return decision;
}

/** Returns a reservation whose transaction was never charged. */
export function release(input: GuardInput): void {
  apply(input, -1);
}

function check({ caller, method, feeStroops }: GuardInput): GuardDecision {
  const limits = getLimits();
  const s = currentState();

  if (!Number.isFinite(feeStroops) || feeStroops <= 0) {
    return { ok: false, status: 400, reason: 'Invalid transaction fee' };
  }
  if (feeStroops > limits.maxFeePerTxStroops) {
    return {
      ok: false,
      status: 400,
      reason: `Transaction fee exceeds per-tx cap (${(limits.maxFeePerTxStroops / STROOPS_PER_XLM).toFixed(4)} XLM)`,
    };
  }
  if (s.totalFeeStroops + feeStroops > limits.dailyCapStroops) {
    return {
      ok: false,
      status: 503,
      reason: 'Relayer daily spend cap reached — try again tomorrow',
    };
  }

  const actions = s.actionsByAddress.get(caller) ?? 0;
  if (actions >= limits.maxActionsPerAddress) {
    return {
      ok: false,
      status: 429,
      reason: `Daily action limit reached for this address (${limits.maxActionsPerAddress})`,
    };
  }

  if (method.startsWith('register_user')) {
    const regs = s.registrationsByAddress.get(caller) ?? 0;
    if (regs >= limits.maxRegistrationsPerAddress) {
      return {
        ok: false,
        status: 429,
        reason: `Daily registration limit reached for this address (${limits.maxRegistrationsPerAddress})`,
      };
    }
  }

  return { ok: true };
}

function apply({ caller, method, feeStroops }: GuardInput, sign: 1 | -1): void {
  const s = currentState();
  const bump = (m: Map<string, number>) =>
    m.set(caller, Math.max(0, (m.get(caller) ?? 0) + sign));
  s.totalFeeStroops = Math.max(0, s.totalFeeStroops + sign * feeStroops);
  bump(s.actionsByAddress);
  if (method.startsWith('register_user')) bump(s.registrationsByAddress);
}

/** Diagnostics for the GET endpoint (no secrets). */
export function usageSnapshot() {
  const limits = getLimits();
  const s = currentState();
  return {
    day: s.day,
    spentXlm: +(s.totalFeeStroops / STROOPS_PER_XLM).toFixed(4),
    dailyCapXlm: +(limits.dailyCapStroops / STROOPS_PER_XLM).toFixed(4),
    distinctAddresses: s.actionsByAddress.size,
    limits: {
      maxActionsPerAddress: limits.maxActionsPerAddress,
      maxRegistrationsPerAddress: limits.maxRegistrationsPerAddress,
      maxFeePerTxXlm: +(limits.maxFeePerTxStroops / STROOPS_PER_XLM).toFixed(4),
    },
  };
}
