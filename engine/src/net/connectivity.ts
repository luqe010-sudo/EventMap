// Tells "the source is down" apart from "this computer is offline" (e.g. right after waking
// from sleep, before Wi-Fi and DNS are back). Offline failures must not count against sources.

const NETWORK_ERROR = /ENOTFOUND|EAI_AGAIN|ENETUNREACH|ENETDOWN|EHOSTUNREACH|ECONNREFUSED|ECONNRESET|ETIMEDOUT|fetch failed|network/i;

/** True for errors that a missing internet connection would also produce. */
export function looksLikeNetworkError(message: string): boolean {
  return NETWORK_ERROR.test(message);
}

/** How long to wait before retrying work that failed because the computer was offline. */
export const OFFLINE_RETRY_MS = 5 * 60_000;

/**
 * Checks connectivity with one request to our own Supabase origin (any HTTP answer = online).
 * The answer is cached for 20 s so a burst of failures costs one probe.
 */
export function createConnectivityProbe(probeUrl: string | null, fetchImpl: typeof fetch = fetch, vpnUp: (() => boolean) | null = null): () => Promise<boolean> {
  let cached: { at: number; up: boolean } | null = null;
  let pending: Promise<boolean> | null = null;
  return async () => {
    // VPN required but down: report offline without sending the probe through the home connection.
    if (vpnUp && !vpnUp()) return false;
    if (!probeUrl) return true;
    if (cached && Date.now() - cached.at < 20_000) return cached.up;
    pending ??= fetchImpl(probeUrl, { method: "HEAD", signal: AbortSignal.timeout(8000) })
      .then(() => true, () => false)
      .then(up => { cached = { at: Date.now(), up }; return up; })
      .finally(() => { pending = null; });
    return pending;
  };
}
