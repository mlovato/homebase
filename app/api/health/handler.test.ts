/**
 * @jest-environment node
 */
import {
  ATTEMPT_TIMEOUT_MS,
  PROBE_BUDGET_MS,
  RETRY_AFTER_MS,
  checkHealth,
  type HealthStatus,
} from "./handler";

function mockFetch(
  status: number,
  opts?: { throws?: boolean; delay?: number },
) {
  return jest.fn(async (_url: URL | RequestInfo, _init?: RequestInit) => {
    if (opts?.throws) throw new Error("network error");
    return { ok: status >= 200 && status < 400, status } as Response;
  });
}

/** Runs a check through its retry pause, as a failing one takes it. */
async function checkPastRetry(url: string, fetchFn: typeof fetch) {
  jest.useFakeTimers();
  const result = checkHealth(url, fetchFn);
  await jest.advanceTimersByTimeAsync(RETRY_AFTER_MS);
  return result;
}

describe("checkHealth", () => {
  afterEach(() => jest.useRealTimers());

  it('returns "up" for a 200 response', async () => {
    const result = await checkHealth("http://plex.local:32400", mockFetch(200));
    expect(result).toBe<HealthStatus>("up");
  });

  it('returns "up" for a 301 redirect', async () => {
    const result = await checkHealth(
      "http://sonarr.local:8989",
      mockFetch(301),
    );
    expect(result).toBe<HealthStatus>("up");
  });

  it('returns "up" for a 500 response (service is reachable)', async () => {
    const result = await checkHealth("http://broken.local", mockFetch(500));
    expect(result).toBe<HealthStatus>("up");
  });

  it('returns "up" for a 401 response (auth required but running)', async () => {
    const result = await checkHealth("http://plex.local:32400", mockFetch(401));
    expect(result).toBe<HealthStatus>("up");
  });

  it('returns "up" for a 404 response (server responded)', async () => {
    const result = await checkHealth("http://missing.local", mockFetch(404));
    expect(result).toBe<HealthStatus>("up");
  });

  it('returns "down" when both attempts throw (host unreachable)', async () => {
    const fetchFn = mockFetch(0, { throws: true });
    expect(await checkPastRetry("http://unreachable.local", fetchFn)).toBe(
      "down",
    );
    expect(fetchFn).toHaveBeenCalledTimes(2);
    // No abort timer left behind to hold the process open.
    expect(jest.getTimerCount()).toBe(0);
  });

  it('returns "unknown" for an empty url', async () => {
    const result = await checkHealth("", mockFetch(200));
    expect(result).toBe<HealthStatus>("unknown");
  });

  it('returns "unknown" for a non-http url', async () => {
    const result = await checkHealth("ftp://something.local", mockFetch(200));
    expect(result).toBe<HealthStatus>("unknown");
  });

  // A reverse proxy answers for a backend that is gone: the service is down
  // even though something replied (Share behind the Synology proxy did this).
  it.each([502, 503, 504])(
    'returns "down" when a proxy answers %i for its backend',
    async (status) => {
      expect(
        await checkPastRetry("https://share.example.com", mockFetch(status)),
      ).toBe("down");
    },
  );

  // Following a redirect tested the redirect's target, not the service: Home
  // Assistant Cloud answers its first request but resets the one it points to.
  it("asks without following redirects", async () => {
    const fetchFn = mockFetch(302);
    await checkHealth("https://ha.example.com", fetchFn);
    expect(fetchFn).toHaveBeenCalledWith(
      "https://ha.example.com",
      expect.objectContaining({ method: "HEAD", redirect: "manual" }),
    );
  });

  // A service that presents a certificate completed the handshake: it runs.
  // Self-signed is the norm for LAN https services.
  it('returns "up" when the service presents an untrusted certificate', async () => {
    const fetchFn = jest.fn(async () => {
      throw new TypeError("fetch failed", {
        cause: Object.assign(new Error("self-signed certificate"), {
          code: "DEPTH_ZERO_SELF_SIGNED_CERT",
        }),
      });
    });
    expect(await checkHealth("https://192.168.1.120:3001", fetchFn)).toBe("up");
  });

  it("tries once more before reporting a failure", async () => {
    const fetchFn = jest
      .fn()
      .mockRejectedValueOnce(new TypeError("fetch failed"))
      .mockResolvedValueOnce({ status: 200 } as Response);
    expect(await checkPastRetry("http://plex.local", fetchFn)).toBe("up");
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  // Dozens of checks start together, and a host may reset a handshake made in
  // that burst (Home Assistant Cloud does). Asking again at once meets the same
  // burst; asking a moment later does not.
  it("waits a moment before asking again after a failure that came at once", async () => {
    jest.useFakeTimers();
    const fetchFn = mockFetch(0, { throws: true });
    const result = checkHealth("http://plex.local", fetchFn);

    await jest.advanceTimersByTimeAsync(RETRY_AFTER_MS - 1);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    expect(fetchFn).toHaveBeenCalledTimes(2);
    await expect(result).resolves.toBe("down");
  });

  // The dashboard must show every status within 5 seconds of asking.
  it("gives up on a host that never answers once the probe budget is spent", async () => {
    jest.useFakeTimers();
    const hangs = jest.fn(
      (_url: URL | RequestInfo, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) =>
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          ),
        ),
    );
    let settled = false;
    const result = checkHealth("http://100.87.19.36:3002", hangs).finally(
      () => {
        settled = true;
      },
    );

    await jest.advanceTimersByTimeAsync(ATTEMPT_TIMEOUT_MS);
    expect(hangs).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(
      PROBE_BUDGET_MS - ATTEMPT_TIMEOUT_MS - 1,
    );
    expect(settled).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    await expect(result).resolves.toBe("down");
    expect(PROBE_BUDGET_MS).toBeLessThanOrEqual(4000);
  });
});
