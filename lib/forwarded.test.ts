import { firstForwardedValue, requestHost } from "./forwarded";

describe("firstForwardedValue", () => {
  it.each([
    ["home.example.com", "home.example.com"],
    ["home.example.com, edge.internal", "home.example.com"],
    ["  home.example.com , edge.internal ", "home.example.com"],
    ["https,http", "https"],
  ])("reads %p as %p", (raw, expected) => {
    expect(firstForwardedValue(raw)).toBe(expected);
  });

  // Absent and blank must answer the same, so callers can fall back with `??`.
  it.each([null, "", "   ", ", edge.internal"])(
    "treats %p as absent",
    (raw) => {
      expect(firstForwardedValue(raw)).toBeNull();
    },
  );
});

describe("requestHost", () => {
  it("prefers the host the proxy says the browser visited", () => {
    const headers = new Headers({
      host: "172.17.0.5:3000",
      "x-forwarded-host": "home.example.com, edge.internal",
    });
    expect(requestHost(headers)).toBe("home.example.com");
  });

  it("falls back to Host without a proxy", () => {
    expect(requestHost(new Headers({ host: "192.168.1.120:7000" }))).toBe(
      "192.168.1.120:7000",
    );
  });
});
