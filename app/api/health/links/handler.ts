import type { Network } from "@/lib/clientNetwork";
import { checkHealth, type HealthStatus } from "../handler";

/** One line of the stream: the network first, then one per url. */
export type HealthMessage =
  { network: Network } | { url: string; status: HealthStatus };

const encoder = new TextEncoder();

/**
 * Newline-delimited JSON, each status sent the moment its own check answers,
 * so a slow or unreachable service holds back nothing but itself.
 *
 * The checks start at once; only their lines wait for the network, which may
 * take a DNS lookup to decide and always goes out first.
 */
export function healthStream(
  network: Promise<Network>,
  urls: string[],
  checker: (url: string) => Promise<HealthStatus> = checkHealth,
): ReadableStream<Uint8Array> {
  let open = true;
  return new ReadableStream({
    async start(controller) {
      const send = (message: HealthMessage) => {
        if (open)
          controller.enqueue(encoder.encode(JSON.stringify(message) + "\n"));
      };
      const networkSent = network.then((decided) => send({ network: decided }));
      await Promise.all(
        urls.map(async (url) => {
          const status = await checker(url).catch(
            (): HealthStatus => "unknown",
          );
          await networkSent;
          send({ url, status });
        }),
      );
      await networkSent;
      if (open) controller.close();
    },
    // The browser left (a new round, a closed tab): the checks still finish,
    // but writing to the cancelled stream would throw.
    cancel() {
      open = false;
    },
  });
}
