/**
 * Part of Auto-Delete Cookies for Privacy, a fork of Cookie AutoDelete.
 * Copyright (c) 2017-2022 Kenny Do and CAD Team; fork changes (c) 2026 j127.
 * Licensed under MIT (see LICENSE).
 */
import {
  browserCapabilities,
  CAPABILITIES,
  CURRENT_BROWSER,
} from "@/services/browser-capabilities";

describe("CAPABILITIES", () => {
  it("declares the chrome capability map", () => {
    expect(CAPABILITIES.chrome).toEqual({
      browsingDataScoping: "origins",
      cacheHostScopable: true,
      supportsFirstPartyDomain: false,
      supportsContextualIdentities: false,
      storeIdScheme: "chrome",
      extraRemovalTypes: {
        ServiceWorkers: ["cacheStorage"],
        IndexedDB: ["fileSystems"],
      },
      cookieRemoveReportsMisses: false,
      storageRemovalIgnoresPartitions: false,
      storeScopedSiteDataTypes: [],
      supportsTabUpdateFilter: false,
      markersWithoutSiteData: true,
    });
  });

  it("declares the firefox capability map", () => {
    expect(CAPABILITIES.firefox).toEqual({
      browsingDataScoping: "hostnames",
      cacheHostScopable: false,
      supportsFirstPartyDomain: true,
      supportsContextualIdentities: true,
      storeIdScheme: "firefox",
      extraRemovalTypes: {},
      cookieRemoveReportsMisses: true,
      storageRemovalIgnoresPartitions: true,
      storeScopedSiteDataTypes: ["LocalStorage", "IndexedDB"],
      supportsTabUpdateFilter: true,
      markersWithoutSiteData: false,
    });
  });
});

describe("CURRENT_BROWSER binding", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("defaults to chrome under the test setup", () => {
    expect(CURRENT_BROWSER).toBe("chrome");
    expect(browserCapabilities).toEqual(CAPABILITIES.chrome);
  });

  it("binds to the firefox map when built for firefox", async () => {
    vi.stubGlobal("__BROWSER__", "firefox");
    vi.resetModules();
    const firefoxFlavored = await import("@/services/browser-capabilities");
    expect(firefoxFlavored.CURRENT_BROWSER).toBe("firefox");
    expect(firefoxFlavored.browserCapabilities).toEqual(
      firefoxFlavored.CAPABILITIES.firefox
    );
  });
});

describe("runtime API presence on the Chrome build", () => {
  it("never reports containers, even with the API object present", async () => {
    const { hasContainerApi } = await import("@/services/browser-capabilities");
    expect(global.browser.contextualIdentities).toBeDefined();
    expect(hasContainerApi()).toBe(false);
  });

  it("reports context menus by the API's presence", async () => {
    const { hasContextMenuApi } =
      await import("@/services/browser-capabilities");
    expect(hasContextMenuApi()).toBe(true);
    const menus = global.browser.contextMenus;
    try {
      delete (global.browser as unknown as Record<string, unknown>)
        .contextMenus;
      expect(hasContextMenuApi()).toBe(false);
    } finally {
      global.browser.contextMenus = menus;
    }
  });

  it("reports sync storage by the API's presence (#587)", async () => {
    const { hasSyncStorageApi } =
      await import("@/services/browser-capabilities");
    expect(hasSyncStorageApi()).toBe(true);
    const syncArea = global.browser.storage.sync;
    try {
      delete (global.browser.storage as unknown as Record<string, unknown>)
        .sync;
      expect(hasSyncStorageApi()).toBe(false);
    } finally {
      global.browser.storage.sync = syncArea;
    }
  });

  it("reports no sync storage on Firefox for Android, where it never leaves the device", async () => {
    const { hasSyncStorageApi } =
      await import("@/services/browser-capabilities");
    // Android has storage.sync but no windows API; its storage.sync only
    // stores locally, so the sync switch must not be offered there.
    const windows = global.browser.windows;
    try {
      delete (global.browser as unknown as Record<string, unknown>).windows;
      expect(global.browser.storage.sync).toBeDefined();
      expect(hasSyncStorageApi()).toBe(false);
    } finally {
      global.browser.windows = windows;
    }
  });
});
