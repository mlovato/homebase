"use client";

import {
  createContext,
  useContext,
  useState,
  useEffect,
  useMemo,
  useRef,
} from "react";
import type { HealthStatus } from "@/app/api/health/handler";
import type { HealthMessage } from "@/app/api/health/links/handler";
import type { Network } from "@/lib/clientNetwork";
import { readHealthFeed } from "@/lib/healthFeed";
import {
  resolveLink,
  type HealthState,
  type ResolvedLink,
} from "@/lib/resolveLink";
import type { Link } from "@/lib/types";

/**
 * The promise to the user: every status is on screen within this long of
 * asking. The server's own checks give up sooner (3.5 s), so this only cuts
 * off a feed that stalled on the way and shows what it left out as down.
 */
export const ROUND_TIMEOUT_MS = 5000;

export type Checker = typeof readHealthFeed;

export const HealthCheckContext = createContext<HealthState>({
  network: null,
  statuses: {},
});

export function useResolvedLink(
  link: Pick<Link, "url" | "url_alt">,
): ResolvedLink {
  return resolveLink(link, useContext(HealthCheckContext));
}

interface HealthCheckProviderProps {
  urls: string[];
  intervalMs: number | null;
  /** Where the browser is, when the page decided it as it rendered. */
  network?: Network;
  checker?: Checker;
  children: React.ReactNode;
}

/**
 * Polls the server's status feed. The server checks every url, from where the
 * services run: a browser cannot probe an http:// address from an https page,
 * and the network it is on decides only which url a link opens.
 */
export function HealthCheckProvider({
  urls,
  intervalMs,
  network: renderedNetwork,
  checker = readHealthFeed,
  children,
}: HealthCheckProviderProps) {
  // The feed names the network again each round, for a page that could not.
  const [network, setNetwork] = useState<Network | null>(
    renderedNetwork ?? null,
  );
  const [statuses, setStatuses] = useState<Record<string, HealthStatus>>({});
  const checkerRef = useRef(checker);
  checkerRef.current = checker;
  // Deduplicated and order-independent: the caller rebuilds this list from
  // component state, so a drag-and-drop reorder hands over the same urls in a
  // new order. Keying on the raw array restarted the whole cycle for a reorder.
  // It restarts on a real change, so a link just added is checked at once.
  const urlsKey = JSON.stringify([...new Set(urls)].sort());

  useEffect(() => {
    const targets: string[] = JSON.parse(urlsKey);
    if (targets.length === 0 || intervalMs === null) return;

    let timeoutId: ReturnType<typeof setTimeout>;
    // The round in flight; a newer round or the cleanup replaces it, and a
    // replaced round may no longer write.
    let round: AbortController | null = null;

    const setStatus = (url: string, status: HealthStatus) =>
      setStatuses((prev) =>
        prev[url] === status ? prev : { ...prev, [url]: status },
      );

    const check = async () => {
      round?.abort();
      const controller = new AbortController();
      round = controller;
      const isCurrent = () => round === controller;
      const cutOff = setTimeout(() => controller.abort(), ROUND_TIMEOUT_MS);
      const reported = new Set<string>();

      const onMessage = (message: HealthMessage) => {
        if (!isCurrent()) return;
        if ("network" in message) {
          setNetwork(message.network);
        } else {
          reported.add(message.url);
          setStatus(message.url, message.status);
        }
      };

      try {
        const outcome = await checkerRef.current(controller.signal, onMessage);
        if (!isCurrent()) return;
        // A refusal (an expired session) says nothing about the services.
        if (outcome === "refused") setStatuses({});
      } catch {
        if (!isCurrent()) return;
        // No answer within the round, or none at all: offline, or the
        // dashboard is down. Nothing it has not vouched for can be opened.
        targets
          .filter((url) => !reported.has(url))
          .forEach((url) => setStatus(url, "down"));
      } finally {
        clearTimeout(cutOff);
      }

      // Hidden tabs stop polling; onVisibilityChange restarts the chain. Without
      // this a dashboard left open in a background tab pings every service for
      // as long as the browser is running.
      if (document.visibilityState === "hidden") return;
      timeoutId = setTimeout(check, intervalMs);
    };

    check();

    function onVisibilityChange() {
      if (document.visibilityState === "visible") {
        clearTimeout(timeoutId);
        check();
      }
    }

    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      round?.abort();
      round = null;
      clearTimeout(timeoutId);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [urlsKey, intervalMs]);

  const value = useMemo(() => ({ network, statuses }), [network, statuses]);

  return (
    <HealthCheckContext.Provider value={value}>
      {children}
    </HealthCheckContext.Provider>
  );
}
