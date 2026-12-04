/**
 * @jest-environment jsdom
 */
import React from "react";
import { render, screen, act } from "@testing-library/react";
import type { HealthMessage } from "@/app/api/health/links/handler";
import {
  HealthCheckProvider,
  ROUND_TIMEOUT_MS,
  useResolvedLink,
  type Checker,
} from "./HealthCheckContext";

const A = "http://a.local";
const B = "http://b.local";

function Consumer({ url, alt = null }: { url: string; alt?: string | null }) {
  const { href, status } = useResolvedLink({ url, url_alt: alt });
  return (
    <span data-testid="link" data-href={href}>
      {status}
    </span>
  );
}

const statuses = () =>
  screen.getAllByTestId("link").map((element) => element.textContent);

/** A feed that hands over the given lines, then ends. */
const feedOf =
  (...messages: HealthMessage[]): Checker =>
  async (_signal, onMessage) => {
    messages.forEach(onMessage);
    return "answered";
  };

/** A feed the test drives line by line, failed on demand. */
function controlledFeed() {
  const control = {
    send: (_message: HealthMessage) => {},
    fail: (_error: Error) => {},
    signal: null as AbortSignal | null,
  };
  const checker: Checker = (signal, onMessage) =>
    new Promise((_resolve, reject) => {
      control.signal = signal;
      control.send = onMessage;
      control.fail = reject;
      signal.addEventListener("abort", () =>
        reject(new DOMException("aborted", "AbortError")),
      );
    });
  return { checker, control };
}

function renderProvider(
  checker: Checker,
  {
    urls = [A, B],
    intervalMs = 10000 as number | null,
    network = undefined as "lan" | "remote" | undefined,
    children = (
      <>
        <Consumer url={A} />
        <Consumer url={B} />
      </>
    ) as React.ReactNode,
  } = {},
) {
  return render(
    <HealthCheckProvider
      urls={urls}
      intervalMs={intervalMs}
      network={network}
      checker={checker}
    >
      {children}
    </HealthCheckProvider>,
  );
}

describe("useResolvedLink", () => {
  it("is still checking without a provider", () => {
    render(<Consumer url={A} />);
    expect(statuses()).toEqual(["unknown"]);
  });
});

describe("HealthCheckProvider", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => {
    jest.useRealTimers();
    // Unconditional, so a failing assertion cannot leak "hidden" into the
    // tests that follow.
    Object.defineProperty(document, "visibilityState", {
      value: "visible",
      configurable: true,
    });
  });

  it("shows each status the moment its line arrives", async () => {
    const { checker, control } = controlledFeed();
    renderProvider(checker);
    await act(async () => {});
    expect(statuses()).toEqual(["unknown", "unknown"]);

    await act(async () => control.send({ url: A, status: "up" }));
    expect(statuses()).toEqual(["up", "unknown"]);

    await act(async () => control.send({ url: B, status: "down" }));
    expect(statuses()).toEqual(["up", "down"]);
  });

  it("opens the url the network calls for", async () => {
    renderProvider(feedOf({ network: "remote" }), {
      children: <Consumer url={A} alt={B} />,
    });
    await act(async () => {});
    expect(screen.getByTestId("link")).toHaveAttribute("data-href", B);
  });

  // The page decides the network as it renders, so a link opens the right url
  // from the first paint, and even with health checks turned off.
  it("opens the url for the network the page was rendered for", () => {
    renderProvider(feedOf(), {
      intervalMs: null,
      network: "remote",
      children: <Consumer url={A} alt={B} />,
    });
    expect(screen.getByTestId("link")).toHaveAttribute("data-href", B);
  });

  // The promise to the user: every dot settles within 5 seconds of asking.
  it("shows a url that never answered as down once the round is cut off", async () => {
    const { checker, control } = controlledFeed();
    renderProvider(checker);
    await act(async () => control.send({ url: A, status: "up" }));

    await act(async () => {
      jest.advanceTimersByTime(ROUND_TIMEOUT_MS);
    });

    expect(control.signal?.aborted).toBe(true);
    expect(statuses()).toEqual(["up", "down"]);
    expect(ROUND_TIMEOUT_MS).toBeLessThanOrEqual(5000);
  });

  // Offline, or the dashboard itself is down: nothing can be opened.
  it("shows the urls not yet reported as down when the dashboard is unreachable", async () => {
    const { checker, control } = controlledFeed();
    renderProvider(checker);
    await act(async () => control.send({ url: A, status: "up" }));

    await act(async () => control.fail(new TypeError("Failed to fetch")));

    expect(statuses()).toEqual(["up", "down"]);
  });

  // A refusal (an expired session) says nothing about the services.
  it("leaves the urls checking when the dashboard refuses the feed", async () => {
    renderProvider(async () => "refused");
    await act(async () => {});
    expect(statuses()).toEqual(["unknown", "unknown"]);
  });

  it("does not check when urls is empty", () => {
    const checker = jest.fn(feedOf());
    renderProvider(checker, { urls: [] });
    expect(checker).not.toHaveBeenCalled();
  });

  it("does not check when intervalMs is null", () => {
    const checker = jest.fn(feedOf());
    renderProvider(checker, { intervalMs: null });
    expect(checker).not.toHaveBeenCalled();
  });

  it("asks again once the interval has passed", async () => {
    const checker = jest.fn(feedOf({ url: A, status: "up" }));
    renderProvider(checker, { intervalMs: 1000 });
    await act(async () => {});
    expect(checker).toHaveBeenCalledTimes(1);

    await act(async () => {
      jest.advanceTimersByTime(1000);
    });
    expect(checker).toHaveBeenCalledTimes(2);
  });

  // The url list is rebuilt from component state, so a drag-and-drop reorder
  // hands the provider the same urls in a new order. Restarting on that fires a
  // fresh round of pings at every service for a change it cannot see.
  it("does not restart when only the order of the urls changes", async () => {
    const checker = jest.fn(feedOf());
    const { rerender } = renderProvider(checker, { urls: [A, B] });
    await act(async () => {});

    rerender(
      <HealthCheckProvider urls={[B, A]} intervalMs={10000} checker={checker}>
        <span />
      </HealthCheckProvider>,
    );
    await act(async () => {});

    expect(checker).toHaveBeenCalledTimes(1);
  });

  it("cuts off the feed when it unmounts", async () => {
    const { checker, control } = controlledFeed();
    const { unmount } = renderProvider(checker);
    await act(async () => {});

    unmount();

    expect(control.signal?.aborted).toBe(true);
  });

  // Documented behaviour: polling pauses while the tab is hidden. Without this
  // a dashboard left open in a background tab pings every service forever.
  it("stops polling while the tab is hidden", async () => {
    const checker = jest.fn(feedOf());
    Object.defineProperty(document, "visibilityState", {
      value: "hidden",
      configurable: true,
    });
    renderProvider(checker, { intervalMs: 1000 });
    await act(async () => {});

    await act(async () => {
      jest.advanceTimersByTime(5000);
    });
    expect(checker).toHaveBeenCalledTimes(1);
  });

  it("asks again at once when the tab becomes visible", async () => {
    const checker = jest.fn(feedOf());
    renderProvider(checker);
    await act(async () => {});

    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });

    expect(checker).toHaveBeenCalledTimes(2);
  });
});
