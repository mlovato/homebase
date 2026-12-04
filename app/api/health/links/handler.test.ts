/**
 * @jest-environment node
 */
import type { HealthStatus } from "../handler";
import { healthStream, type HealthMessage } from "./handler";

async function readLines(stream: ReadableStream<Uint8Array>) {
  const text = await new Response(stream).text();
  return text
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as HealthMessage);
}

const lan = Promise.resolve("lan" as const);

describe("healthStream", () => {
  // Deciding the network may wait on DNS; the checks must not wait with it.
  it("starts every check before the network is known", async () => {
    const checker = jest.fn(() => new Promise<HealthStatus>(() => {}));
    const reader = healthStream(
      new Promise(() => {}),
      ["http://a.local", "http://b.local"],
      checker,
    ).getReader();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(checker).toHaveBeenCalledTimes(2);
    await reader.cancel();
  });

  it("names the network before any status, even one that came first", async () => {
    let decide!: (network: "lan") => void;
    const lines = readLines(
      healthStream(
        new Promise((resolve) => (decide = resolve)),
        ["http://a.local"],
        async () => "up",
      ),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    decide("lan");
    expect(await lines).toEqual([
      { network: "lan" },
      { url: "http://a.local", status: "up" },
    ]);
  });

  it("names the network first, before any check answers", async () => {
    const never = () => new Promise<HealthStatus>(() => {});
    const reader = healthStream(lan, ["http://a.local"], never).getReader();
    const { value } = await reader.read();
    expect(JSON.parse(new TextDecoder().decode(value))).toEqual({
      network: "lan",
    });
    await reader.cancel();
  });

  // A slow service must not hold back the others: each status goes out the
  // moment its own check answers.
  it("sends each status as its check answers, fastest first", async () => {
    let finishSlow!: (status: HealthStatus) => void;
    const checker = (url: string) =>
      url === "http://slow.local"
        ? new Promise<HealthStatus>((resolve) => (finishSlow = resolve))
        : Promise.resolve<HealthStatus>("up");

    const lines = readLines(
      healthStream(
        Promise.resolve("remote"),
        ["http://slow.local", "http://fast.local"],
        checker,
      ),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    finishSlow("down");

    expect(await lines).toEqual([
      { network: "remote" },
      { url: "http://fast.local", status: "up" },
      { url: "http://slow.local", status: "down" },
    ]);
  });

  it('reports "unknown" for a check that throws', async () => {
    const throws = () => Promise.reject(new Error("boom"));
    expect(
      await readLines(healthStream(lan, ["http://a.local"], throws)),
    ).toEqual([
      { network: "lan" },
      { url: "http://a.local", status: "unknown" },
    ]);
  });

  it("stops writing once the browser has gone away", async () => {
    let finish!: (status: HealthStatus) => void;
    const checker = () =>
      new Promise<HealthStatus>((resolve) => (finish = resolve));
    const stream = healthStream(lan, ["http://a.local"], checker);
    const reader = stream.getReader();
    await reader.read();
    await reader.cancel();

    finish("up");
    await new Promise((resolve) => setTimeout(resolve, 0));
    // Reaching here without an unhandled "stream closed" error is the test.
  });
});
