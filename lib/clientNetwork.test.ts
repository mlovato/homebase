/**
 * @jest-environment node
 */
import { clientNetwork, isPrivateAddress, type Resolve } from "./clientNetwork";

describe("isPrivateAddress", () => {
  it.each([
    "192.168.1.20",
    "10.0.0.5",
    "172.16.3.4",
    "172.31.255.1",
    "127.0.0.1",
    "::1",
    "::ffff:192.168.1.20",
  ])("treats %s as a LAN address", (ip) =>
    expect(isPrivateAddress(ip)).toBe(true),
  );

  it.each(["8.8.8.8", "172.32.0.1", "100.87.19.36", "2a01:4f8::1", ""])(
    "treats %s as not a LAN address",
    (ip) => expect(isPrivateAddress(ip)).toBe(false),
  );
});

describe("clientNetwork", () => {
  const PUBLIC_IP = "178.198.1.59";
  const resolvesTo =
    (...addresses: string[]) =>
    async () =>
      addresses;
  const unresolvable = async () => {
    throw new Error("ENOTFOUND");
  };
  const through = (
    headers: Record<string, string>,
    resolve: Resolve = unresolvable,
  ) => clientNetwork(new Headers(headers), resolve);

  it("is the LAN when the page was opened by a LAN address", async () => {
    expect(await through({ host: "192.168.1.120:7000" })).toBe("lan");
    expect(await through({ host: "nas.local:7000" })).toBe("lan");
    expect(await through({ host: "localhost:3000" })).toBe("lan");
  });

  it("is away when the page was opened by a Tailscale address", async () => {
    expect(await through({ host: "100.87.19.36:7000" })).toBe("remote");
  });

  it("is the LAN when the proxy saw the browser at a private address", async () => {
    const headers = {
      host: "home.example.com",
      "x-forwarded-for": "192.168.1.20, 172.17.0.1",
    };
    expect(await through(headers)).toBe("lan");
    expect(
      await through({ host: "home.example.com", "x-real-ip": "192.168.1.20" }),
    ).toBe("lan");
  });

  it("is away when the proxy saw the browser at a public address", async () => {
    const headers = { host: "home.example.com", "x-forwarded-for": "8.8.8.8" };
    expect(await through(headers, resolvesTo(PUBLIC_IP))).toBe("remote");
  });

  // On the LAN the public domain resolves to the router's public address, and
  // a router that rewrites the hairpinned request to that address leaves the
  // proxy seeing it as the client. Same public address: same network.
  it("is the LAN when the browser shares the dashboard's public address", async () => {
    const headers = {
      "x-forwarded-host": "home.example.com",
      host: "172.17.0.5:3000",
      "x-forwarded-for": PUBLIC_IP,
    };
    expect(await through(headers, resolvesTo("2a02::1", PUBLIC_IP))).toBe(
      "lan",
    );
  });

  it("is away when nothing names the browser's address", async () => {
    expect(await through({ host: "home.example.com" })).toBe("remote");
  });
});
