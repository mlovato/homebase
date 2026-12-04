import { withFetchTimeout } from "@/lib/fetchTimeout";

export type HealthStatus = "up" | "down" | "unknown";

/**
 * Both attempts together must fit the dashboard's promise to show every status
 * within 5 seconds of asking, with room left for the request itself.
 */
export const PROBE_BUDGET_MS = 3500;
export const ATTEMPT_TIMEOUT_MS = 1750;
/**
 * The earliest the second attempt starts. Every check of a round starts at
 * once, and a host may reset a handshake made in that burst (Home Assistant
 * Cloud does while the NAS answers forty others); a moment later it answers.
 */
export const RETRY_AFTER_MS = 750;

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/** What a reverse proxy answers for a backend it cannot reach. */
const PROXY_BACKEND_DOWN = new Set([502, 503, 504]);

/**
 * Node's codes for a certificate it refused. A service that presents one has
 * completed the handshake, so it runs: self-signed is the norm on a LAN.
 */
const UNTRUSTED_CERTIFICATE = new Set([
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
  "CERT_HAS_EXPIRED",
  "CERT_NOT_YET_VALID",
  "ERR_TLS_CERT_ALTNAME_INVALID",
]);

function presentedCertificate(error: unknown): boolean {
  const code = (error as { cause?: { code?: unknown } })?.cause?.code;
  return typeof code === "string" && UNTRUSTED_CERTIFICATE.has(code);
}

async function answers(
  url: string,
  fetchFn: typeof fetch,
  timeoutMs: number,
): Promise<boolean> {
  try {
    // The first answer is the service's own: following a redirect tested its
    // target instead, often a login or cloud host that fails on its own.
    const response = await withFetchTimeout(
      (signal) => fetchFn(url, { method: "HEAD", signal, redirect: "manual" }),
      timeoutMs,
    );
    // Any other answer means it runs: 401/403 is a login, 500 a running app.
    return !PROXY_BACKEND_DOWN.has(response.status);
  } catch (error) {
    return presentedCertificate(error);
  }
}

export async function checkHealth(
  url: string,
  fetchFn: typeof fetch = fetch,
): Promise<HealthStatus> {
  if (!url) return "unknown";
  if (!url.startsWith("http://") && !url.startsWith("https://"))
    return "unknown";

  const started = Date.now();
  const elapsed = () => Date.now() - started;
  if (await answers(url, fetchFn, ATTEMPT_TIMEOUT_MS)) return "up";

  // One more attempt, so a dropped packet, a cold start or a reset handshake
  // does not turn a running service red until the next round.
  const pause = RETRY_AFTER_MS - elapsed();
  if (pause > 0) await sleep(pause);
  return (await answers(url, fetchFn, PROBE_BUDGET_MS - elapsed()))
    ? "up"
    : "down";
}
