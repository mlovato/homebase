import type { HealthMessage } from "@/app/api/health/links/handler";

/** "answered": the feed ran to its end. "refused": the dashboard said no. */
export type FeedOutcome = "answered" | "refused";

/**
 * Reads the dashboard's status stream, handing over each line the moment it
 * arrives. Rejects when the dashboard cannot be reached or the read is cut off.
 */
export async function readHealthFeed(
  signal: AbortSignal,
  onMessage: (message: HealthMessage) => void,
): Promise<FeedOutcome> {
  const response = await fetch("/api/health/links", {
    cache: "no-store",
    signal,
  });
  if (!response.ok || !response.body) return "refused";

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return "answered";
    pending += decoder.decode(value, { stream: true });
    const lines = pending.split("\n");
    pending = lines.pop() ?? "";
    for (const line of lines) if (line) onMessage(JSON.parse(line));
  }
}
