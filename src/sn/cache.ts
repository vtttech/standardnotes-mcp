/**
 * How long the in-memory vault snapshot may be served before it is refreshed.
 *
 * Two server processes on one account (say a terminal lane and a remote one)
 * only see each other's writes after a refresh, and writing on top of a stale
 * snapshot could overwrite a newer revision. `ensureFresh` is the single
 * place that decides whether a call needs a refresh first: a TTL for reads,
 * and an unconditional refresh before writes.
 */

export const DEFAULT_CACHE_TTL_MS = 30_000;

/**
 * TTL for read paths, from SN_CACHE_TTL_MS:
 *   0  - refresh before every read (strict, one extra roundtrip per call)
 *   -1 - never refresh (the old "sync only at boot" behaviour, as a rollback)
 * A value that is not a finite number falls back to the default instead of
 * throwing, so a mistyped env var can never break startup.
 */
export function cacheTtlMs(): number {
  const configured = process.env.SN_CACHE_TTL_MS;
  if (configured === undefined || configured === "") return DEFAULT_CACHE_TTL_MS;
  const parsed = Number(configured);
  return Number.isFinite(parsed) ? parsed : DEFAULT_CACHE_TTL_MS;
}

export interface Freshness {
  /** Milliseconds timestamp of the last successful refresh; 0 when never refreshed. */
  lastSyncAt: number;
}

/**
 * Run `refresh` when the snapshot is older than `maxAgeMs`:
 *   negative  - never (the caller opts out)
 *   zero      - always (a write needs a fresh base)
 *   positive  - when `now - lastSyncAt > maxAgeMs`
 *
 * `lastSyncAt` is owned by the refresh callback (the sync routine updates it
 * once a sync succeeds), which keeps this helper free of client state and
 * directly testable.
 */
export async function ensureFresh(
  state: Freshness,
  maxAgeMs: number,
  refresh: () => Promise<void>,
): Promise<void> {
  if (maxAgeMs < 0) return;
  const ageMs = Date.now() - state.lastSyncAt;
  if (maxAgeMs === 0 || ageMs > maxAgeMs) await refresh();
}