import { linkUrls, resolveLink, type HealthState } from "./resolveLink";

const plex = {
  url: "http://192.168.1.120:32400",
  url_alt: "http://100.87.19.36:32400",
};
const sonarr = { url: "http://192.168.1.120:8989", url_alt: null };

const on = (
  network: HealthState["network"],
  statuses: HealthState["statuses"] = {},
  link: { url: string; url_alt: string | null } = plex,
) => resolveLink(link, { network, statuses });

describe("linkUrls", () => {
  it("lists the primary url, then the alternative when there is one", () => {
    expect(linkUrls(plex)).toEqual([plex.url, plex.url_alt]);
    expect(linkUrls(sonarr)).toEqual([sonarr.url]);
  });
});

describe("resolveLink: which url opens", () => {
  it("opens the primary url on the LAN, whatever its status", () => {
    expect(on("lan", { [plex.url]: "down" })).toMatchObject({
      href: plex.url,
      viaAlt: false,
    });
  });

  it("opens the alternative url away from home", () => {
    expect(on("remote", { [plex.url]: "up" })).toMatchObject({
      href: plex.url_alt,
      viaAlt: true,
    });
  });

  it("opens the primary url away from home when there is no alternative", () => {
    expect(on("remote", {}, sonarr)).toMatchObject({
      href: sonarr.url,
      viaAlt: false,
    });
  });

  it("opens the primary url until the network is known", () => {
    expect(on(null).href).toBe(plex.url);
  });
});

// The server checks every url; it cannot reach Tailscale addresses, so an alt
// usually reads "down" while the service runs. Either url answering is proof.
describe("resolveLink: whether the service runs", () => {
  const away = (statuses: HealthState["statuses"]) =>
    on("remote", statuses).status;

  it("is up when either url answered", () => {
    expect(away({ [plex.url]: "up", [plex.url_alt]: "down" })).toBe("up");
    expect(away({ [plex.url]: "down", [plex.url_alt]: "up" })).toBe("up");
  });

  it("is down once every url failed", () => {
    expect(away({ [plex.url]: "down", [plex.url_alt]: "down" })).toBe("down");
  });

  it("is still checking while a url has not answered", () => {
    expect(away({ [plex.url]: "down" })).toBe("unknown");
    expect(away({})).toBe("unknown");
  });

  it("follows the only url of a link without an alternative", () => {
    expect(on("lan", { [sonarr.url]: "down" }, sonarr).status).toBe("down");
  });
});
