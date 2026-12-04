import { lookup } from "node:dns/promises";
import { firstForwardedValue, requestHost } from "./forwarded";

/** Where the browser is: on the home network, or away (over Tailscale). */
export type Network = "lan" | "remote";

const PRIVATE_IPV4 = [
  /^10\./,
  /^127\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
];

export function isPrivateAddress(ip: string): boolean {
  const address = ip.replace(/^::ffff:/i, "");
  return address === "::1" || PRIVATE_IPV4.some((range) => range.test(address));
}

function isLanHost(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    hostname.endsWith(".local") ||
    isPrivateAddress(hostname)
  );
}

/** "home.example.com:443" → "home.example.com"; "[::1]:3000" → "::1". */
function stripPort(host: string): string {
  if (host.startsWith("[")) return host.slice(1, host.indexOf("]"));
  return host.split(":")[0];
}

export type Resolve = (hostname: string) => Promise<string[]>;

const resolveAll: Resolve = async (hostname) =>
  (await lookup(hostname, { all: true })).map((entry) => entry.address);

async function sharesPublicAddress(
  client: string,
  hostname: string,
  resolve: Resolve,
): Promise<boolean> {
  try {
    return (await resolve(hostname)).includes(client);
  } catch {
    return false;
  }
}

/**
 * Decided once per request rather than guessed from which urls answer: a
 * service that is down says nothing about where the browser is.
 */
export async function clientNetwork(
  headers: Pick<Headers, "get">,
  resolve: Resolve = resolveAll,
): Promise<Network> {
  const host = requestHost(headers);
  const hostname = host === null ? null : stripPort(host);
  // Opened by a LAN address: no route reaches one from away (the NAS
  // advertises no Tailscale subnet).
  if (hostname !== null && isLanHost(hostname)) return "lan";

  const client =
    firstForwardedValue(headers.get("x-forwarded-for")) ??
    firstForwardedValue(headers.get("x-real-ip"));
  if (client === null) return "remote";
  if (isPrivateAddress(client)) return "lan";
  // A LAN visit to the public domain hairpins through the router, which may
  // hand the proxy its own public address as the client's.
  return hostname !== null &&
    (await sharesPublicAddress(client, hostname, resolve))
    ? "lan"
    : "remote";
}
