import type { HealthStatus } from "@/app/api/health/handler";
import type { Network } from "./clientNetwork";
import type { Link } from "./types";

export interface HealthState {
  /** Null until the server has said where the browser is. */
  network: Network | null;
  statuses: Record<string, HealthStatus>;
}

export interface ResolvedLink {
  href: string;
  viaAlt: boolean;
  status: HealthStatus;
}

type LinkUrls = Pick<Link, "url" | "url_alt">;

/**
 * Every url a link has: what the server checks, what the dashboard waits for,
 * and what decides its status. One rule, so those three lists cannot drift.
 */
export function linkUrls(link: LinkUrls): string[] {
  return link.url_alt ? [link.url, link.url_alt] : [link.url];
}

function serviceStatus(statuses: (HealthStatus | undefined)[]): HealthStatus {
  if (statuses.includes("up")) return "up";
  return statuses.every((status) => status === "down") ? "down" : "unknown";
}

/**
 * Which url a link opens and whether its service runs, decided in one place so
 * the dashboard and the search agree.
 *
 * The url follows the network alone, never a status: the server's view of a
 * url says whether the service runs, not whether this device can open it.
 */
export function resolveLink(
  link: LinkUrls,
  { network, statuses }: HealthState,
): ResolvedLink {
  const urls = linkUrls(link);
  const viaAlt = network === "remote" && urls.length > 1;
  return {
    href: viaAlt ? urls[1] : link.url,
    viaAlt,
    status: serviceStatus(urls.map((url) => statuses[url])),
  };
}
