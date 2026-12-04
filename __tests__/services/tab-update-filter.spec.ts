/**
 * Part of Auto-Delete Cookies for Privacy, a fork of Cookie AutoDelete.
 * Copyright (c) 2026 j127. Licensed under MIT (see LICENSE).
 */
import {
  TAB_UPDATE_PROPERTIES,
  addTabUpdatedListener,
  isHandledTabChange,
} from "@/services/tab-update-filter";

// #643: a page changing its title once a second made the extension
// recount that tab's cookies once a second. Only loads, navigations and
// discards reach the background's tabs.onUpdated handlers now.

const tab = { id: 1, url: "https://example.com/" } as browser.tabs.Tab;

describe("isHandledTabChange", () => {
  it.each([
    [{ status: "loading" }],
    [{ status: "complete" }],
    [{ url: "https://example.com/next" }],
    [{ discarded: true }],
    [{ discarded: false }],
    [{ status: "complete", title: "Example" }],
  ])("handles %j", (changeInfo) => {
    expect(isHandledTabChange(changeInfo as browser.tabs.TabChangeInfo)).toBe(
      true
    );
  });

  it.each([
    [{ title: "Inbox (3)" }],
    [{ favIconUrl: "https://example.com/favicon.ico" }],
    [{ audible: true }],
    [{ attention: true }],
    [{ isArticle: true }],
    [{}],
  ])("ignores %j", (changeInfo) => {
    expect(isHandledTabChange(changeInfo as browser.tabs.TabChangeInfo)).toBe(
      false
    );
  });
});

describe("addTabUpdatedListener on the Chrome build", () => {
  const addListener = global.browser.tabs.onUpdated.addListener;

  it("registers without a filter, which Chrome would reject", () => {
    addTabUpdatedListener(vi.fn());
    expect(addListener).toHaveBeenCalledTimes(1);
    expect(addListener.mock.calls[0]).toHaveLength(1);
  });

  it("passes a handled change through with its arguments", () => {
    const listener = vi.fn(() => "result");
    addTabUpdatedListener(listener);
    const registered = addListener.mock.calls[0][0] as (
      ...args: unknown[]
    ) => unknown;
    expect(registered(1, { status: "complete" }, tab)).toBe("result");
    expect(listener).toHaveBeenCalledWith(1, { status: "complete" }, tab);
  });

  it("drops a title-only change", () => {
    const listener = vi.fn();
    addTabUpdatedListener(listener);
    const registered = addListener.mock.calls[0][0] as (
      ...args: unknown[]
    ) => unknown;
    expect(registered(1, { title: "Inbox (3)" }, tab)).toBeUndefined();
    expect(listener).not.toHaveBeenCalled();
  });
});

describe("addTabUpdatedListener on the Firefox build", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("asks Firefox desktop for only the handled properties", async () => {
    vi.stubGlobal("__BROWSER__", "firefox");
    vi.resetModules();
    const firefoxFlavored = await import("@/services/tab-update-filter");
    firefoxFlavored.addTabUpdatedListener(vi.fn());
    const addListener = global.browser.tabs.onUpdated.addListener;
    expect(addListener).toHaveBeenCalledTimes(1);
    expect(addListener.mock.calls[0][1]).toEqual({
      properties: ["status", "url", "discarded"],
    });
  });

  it("still drops a title-only change itself", async () => {
    vi.stubGlobal("__BROWSER__", "firefox");
    vi.resetModules();
    const firefoxFlavored = await import("@/services/tab-update-filter");
    const listener = vi.fn();
    firefoxFlavored.addTabUpdatedListener(listener);
    const registered = global.browser.tabs.onUpdated.addListener.mock
      .calls[0][0] as (...args: unknown[]) => unknown;
    registered(1, { title: "Inbox (3)" }, tab);
    expect(listener).not.toHaveBeenCalled();
  });

  it("falls back to one registration without the filter when it is rejected", async () => {
    vi.stubGlobal("__BROWSER__", "firefox");
    vi.resetModules();
    const firefoxFlavored = await import("@/services/tab-update-filter");
    const addListener = global.browser.tabs.onUpdated.addListener;
    addListener.mockImplementationOnce(() => {
      throw new Error(
        "Incorrect argument types for tabs.onUpdated.addListener."
      );
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const listener = vi.fn();
    expect(() => firefoxFlavored.addTabUpdatedListener(listener)).not.toThrow();
    expect(addListener).toHaveBeenCalledTimes(2);
    expect(addListener.mock.calls[1]).toHaveLength(1);
    expect(addListener.mock.calls[1][0]).toBe(addListener.mock.calls[0][0]);
    expect(warn).toHaveBeenCalledTimes(1);
    const registered = addListener.mock.calls[1][0] as (
      ...args: unknown[]
    ) => unknown;
    registered(1, { title: "Inbox (3)" }, tab);
    expect(listener).not.toHaveBeenCalled();
    registered(1, { status: "complete" }, tab);
    expect(listener).toHaveBeenCalledWith(1, { status: "complete" }, tab);
    warn.mockRestore();
  });
});

// Firefox for Android runs the Firefox build without the windows API, and
// its tabs.onUpdated takes no filter (bug 1713819).
describe("addTabUpdatedListener on Firefox for Android", () => {
  const b = global.browser as unknown as Record<string, unknown>;
  const windows = b.windows;

  afterEach(() => {
    b.windows = windows;
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("registers without a filter where the windows API is missing", async () => {
    vi.stubGlobal("__BROWSER__", "firefox");
    vi.resetModules();
    delete b.windows;
    const firefoxFlavored = await import("@/services/tab-update-filter");
    firefoxFlavored.addTabUpdatedListener(vi.fn());
    const addListener = global.browser.tabs.onUpdated.addListener;
    expect(addListener).toHaveBeenCalledTimes(1);
    expect(addListener.mock.calls[0]).toHaveLength(1);
  });

  it("still drops a title-only change", async () => {
    vi.stubGlobal("__BROWSER__", "firefox");
    vi.resetModules();
    delete b.windows;
    const firefoxFlavored = await import("@/services/tab-update-filter");
    const listener = vi.fn();
    firefoxFlavored.addTabUpdatedListener(listener);
    const registered = global.browser.tabs.onUpdated.addListener.mock
      .calls[0][0] as (...args: unknown[]) => unknown;
    registered(1, { title: "Inbox (3)" }, tab);
    expect(listener).not.toHaveBeenCalled();
  });
});

describe("TAB_UPDATE_PROPERTIES", () => {
  it("lists exactly status, url and discarded", () => {
    expect([...TAB_UPDATE_PROPERTIES]).toEqual(["status", "url", "discarded"]);
  });
});
