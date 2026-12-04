/**
 * @jest-environment node
 */
import type { HealthMessage } from "@/app/api/health/links/handler";
import { readHealthFeed } from "./healthFeed";

const realFetch = global.fetch;
afterEach(() => {
  global.fetch = realFetch;
});

function serverStreams(...chunks: string[]) {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      chunks.forEach((chunk) => controller.enqueue(encoder.encode(chunk)));
      controller.close();
    },
  });
  global.fetch = jest.fn(async () => new Response(body)) as typeof fetch;
  return global.fetch as jest.Mock;
}

async function read() {
  const messages: HealthMessage[] = [];
  const outcome = await readHealthFeed(new AbortController().signal, (m) =>
    messages.push(m),
  );
  return { outcome, messages };
}

describe("readHealthFeed", () => {
  it("asks the dashboard's own feed, uncached", async () => {
    const spy = serverStreams("");
    await read();
    expect(spy).toHaveBeenCalledWith("/api/health/links", {
      cache: "no-store",
      signal: expect.any(AbortSignal),
    });
  });

  it("hands over each line as it arrives, even one split across chunks", async () => {
    serverStreams(
      '{"network":"lan"}\n{"url":"http://a.local","st',
      'atus":"up"}\n',
      '{"url":"http://b.local","status":"down"}\n',
    );
    expect(await read()).toEqual({
      outcome: "answered",
      messages: [
        { network: "lan" },
        { url: "http://a.local", status: "up" },
        { url: "http://b.local", status: "down" },
      ],
    });
  });

  it('is "refused" when the dashboard answers with an error', async () => {
    global.fetch = jest.fn(
      async () => new Response("{}", { status: 401 }),
    ) as typeof fetch;
    expect(await read()).toEqual({ outcome: "refused", messages: [] });
  });

  it("rejects when the dashboard cannot be reached", async () => {
    global.fetch = jest
      .fn()
      .mockRejectedValue(new TypeError("Failed to fetch"));
    await expect(read()).rejects.toThrow("Failed to fetch");
  });
});
