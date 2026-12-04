/**
 * @jest-environment node
 */
import { NextRequest } from "next/server";
import { getAuthenticatedUser } from "@/lib/apiAuth";
import { getAllLinks } from "@/lib/repositories/links";
import type { Link } from "@/lib/types";
import { GET } from "./route";

jest.mock("@/lib/apiAuth", () => ({ getAuthenticatedUser: jest.fn() }));
jest.mock("@/lib/db", () => ({ getDb: jest.fn() }));
jest.mock("@/lib/repositories/links", () => ({ getAllLinks: jest.fn() }));

const mockAuth = getAuthenticatedUser as jest.MockedFunction<
  typeof getAuthenticatedUser
>;
const mockLinks = getAllLinks as jest.MockedFunction<typeof getAllLinks>;

const realFetch = global.fetch;

afterEach(() => {
  global.fetch = realFetch;
  mockAuth.mockReset();
  mockLinks.mockReset();
});

function request(headers: Record<string, string> = {}) {
  return new NextRequest("http://192.168.1.120:7000/api/health/links", {
    headers,
  });
}

describe("GET /api/health/links", () => {
  it("refuses without a session", async () => {
    mockAuth.mockResolvedValue(null);
    const res = await GET(request());
    expect(res.status).toBe(401);
    expect(mockLinks).not.toHaveBeenCalled();
  });

  it("streams the network, then the status of each of the caller's urls", async () => {
    mockAuth.mockResolvedValue({ userId: 7, role: "user" });
    mockLinks.mockReturnValue([
      { url: "http://plex.local:32400", url_alt: null } as Link,
    ]);
    global.fetch = jest.fn(async () => ({
      status: 200,
    })) as unknown as typeof fetch;

    const res = await GET(request({ host: "192.168.1.120:7000" }));

    expect(mockLinks).toHaveBeenCalledWith(undefined, 7);
    expect(res.headers.get("content-type")).toBe("application/x-ndjson");
    expect(await res.text()).toBe(
      '{"network":"lan"}\n{"url":"http://plex.local:32400","status":"up"}\n',
    );
  });

  // nginx (the Synology reverse proxy) holds a proxied response until it is
  // complete unless told not to, and compression waits for a full block:
  // either would deliver every status at once, as late as the slowest.
  it("asks proxies and compression not to hold the stream back", async () => {
    mockAuth.mockResolvedValue({ userId: 7, role: "user" });
    mockLinks.mockReturnValue([]);

    const res = await GET(request());

    expect(res.headers.get("x-accel-buffering")).toBe("no");
    expect(res.headers.get("cache-control")).toBe("no-store, no-transform");
  });
});
