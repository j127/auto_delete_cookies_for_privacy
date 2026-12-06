/**
 * Part of Auto-Delete Cookies for Privacy, a fork of Cookie AutoDelete.
 * Copyright (c) 2017-2022 Kenny Do and CAD Team; fork changes (c) 2026 j127.
 * Licensed under MIT (see LICENSE).
 */

/**
 * Firefox-flavored cleanCookiesOperation specs. The cleanup service binds
 * its store-enumeration branch to the build-time browser identity, so this
 * file stubs __BROWSER__ to "firefox" and re-imports the module graph —
 * everything else runs on the shared Chrome-flavored mock tree from
 * __tests__/setup.js.
 */
import { when } from "jest-when";

vi.stubGlobal("__BROWSER__", "firefox");
vi.resetModules();
const {
  cleanCookiesOperation,
  cleanSiteData,
  clearCookiesForThisDomain,
  clearCookieTypeSiteData,
  clearSiteDataForThisDomain,
  isDomainProtectedInStore,
  otherBrowsingDataCleanup,
  siteDataWipeStore,
} = await import("@/services/cleanup-service");
const { getAllCookiesForDomain } = await import("@/services/libs");
const { initialState } = await import("@/redux/state");
const { OpenTabStatus, ReasonClean, SettingID, SiteDataType } =
  await import("@/typings/enums");

const containerCookie: browser.cookies.Cookie = {
  domain: "work.example",
  firstPartyDomain: "work.example",
  hostOnly: true,
  httpOnly: false,
  name: "sessionid",
  path: "/",
  sameSite: "no_restriction",
  secure: true,
  session: false,
  storeId: "firefox-container-9",
  value: "abc",
};

describe("cleanCookiesOperation() on Firefox", () => {
  beforeEach(() => {
    when(global.browser.tabs.query)
      .calledWith(expect.any(Object))
      .mockResolvedValue([] as never);
    when(global.browser.extension.isAllowedIncognitoAccess)
      .calledWith()
      .mockResolvedValue(true as never);
    // The container store has NO open tabs, so the cookies API does not
    // report it — only contextualIdentities.query knows it exists.
    when(global.browser.cookies.getAllCookieStores)
      .calledWith()
      .mockResolvedValue([{ id: "firefox-default" }] as never);
    when(global.browser.contextualIdentities.query)
      .calledWith(expect.any(Object))
      .mockResolvedValue([
        {
          cookieStoreId: "firefox-container-9",
          color: "orange",
          colorCode: "#ff9f00",
          icon: "briefcase",
          iconUrl: "resource://usercontext-content/briefcase.svg",
          name: "Work",
        },
      ] as never);
    when(global.browser.cookies.getAll)
      .calledWith({
        storeId: "firefox-container-9",
        firstPartyDomain: null,
        partitionKey: {},
      })
      .mockResolvedValue([containerCookie] as never);
    when(global.browser.cookies.remove)
      .calledWith(expect.any(Object))
      .mockResolvedValue({} as never);
    when(global.browser.browsingData.remove)
      .calledWith(expect.any(Object), expect.any(Object))
      .mockResolvedValue(undefined as never);
  });

  // #655 is Chrome-only: a cookies-only cleanup on Firefox that removes a
  // marker runs no browsingData removal at all.
  it("runs no browsingData removal for a removed marker with cookies-only cleaning", async () => {
    const siteDataOff: State = {
      ...initialState,
      settings: {
        ...initialState.settings,
        ...Object.fromEntries(
          [
            SettingID.CLEANUP_CACHE,
            SettingID.CLEANUP_INDEXEDDB,
            SettingID.CLEANUP_LOCALSTORAGE,
            SettingID.CLEANUP_PLUGINDATA,
            SettingID.CLEANUP_SERVICEWORKERS,
          ].map((name) => [name, { name, value: false }])
        ),
      },
    };
    when(global.browser.cookies.getAll)
      .calledWith({
        storeId: "firefox-container-9",
        firstPartyDomain: null,
        partitionKey: {},
      })
      .mockResolvedValue([
        {
          ...containerCookie,
          name: "ADCPBrowsingDataCleanup",
          path: "/marker",
        },
      ] as never);
    global.browser.browsingData.remove.mockClear();
    await cleanCookiesOperation(siteDataOff, {
      greyCleanup: false,
      ignoreOpenTabs: false,
    });
    expect(global.browser.cookies.remove).toHaveBeenCalledWith(
      expect.objectContaining({ name: "ADCPBrowsingDataCleanup" })
    );
    expect(global.browser.browsingData.remove).not.toHaveBeenCalled();
  });

  it("enumerates the firefox stores plus containers from contextualIdentities", async () => {
    await cleanCookiesOperation(initialState, {
      greyCleanup: false,
      ignoreOpenTabs: false,
    });
    const queriedStoreIds = global.browser.cookies.getAll.mock.calls.map(
      (call: { storeId: string }[]) => call[0].storeId
    );
    expect(queriedStoreIds).toContain("firefox-default");
    expect(queriedStoreIds).toContain("firefox-private");
    expect(queriedStoreIds).toContain("firefox-container-9");
    // No Chrome pseudo stores on the firefox build.
    expect(queriedStoreIds).not.toContain("0");
    expect(queriedStoreIds).not.toContain("1");
  });

  it("cleans cookies from a container that has no open tabs (audit bug 6a)", async () => {
    const result = await cleanCookiesOperation(initialState, {
      greyCleanup: false,
      ignoreOpenTabs: false,
    });
    expect(global.browser.cookies.remove).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "sessionid",
        storeId: "firefox-container-9",
        // The enumerated cookie's firstPartyDomain must be echoed back or
        // the removal misses under FPI.
        firstPartyDomain: "work.example",
      })
    );
    expect(result.cachedResults.recentlyCleaned).toBe(1);
  });

  // Firefox resolves cookies.remove with null when no cookie matched, so
  // its result already tells a removal from a miss: no second read.
  it("trusts cookies.remove and does not read a store again", async () => {
    // The mock still lists the cookie after removing; on Chrome that would
    // count as a miss.
    const result = await cleanCookiesOperation(initialState, {
      greyCleanup: false,
      ignoreOpenTabs: false,
    });
    const containerReads = global.browser.cookies.getAll.mock.calls.filter(
      (call: { storeId: string }[]) => call[0].storeId === "firefox-container-9"
    );
    expect(containerReads).toHaveLength(1);
    expect(result.cachedResults.recentlyCleaned).toBe(1);
  });

  it("does not count a removal Firefox resolved null", async () => {
    when(global.browser.cookies.remove)
      .calledWith(expect.any(Object))
      .mockResolvedValue(null as never);
    const result = await cleanCookiesOperation(initialState, {
      greyCleanup: false,
      ignoreOpenTabs: false,
    });
    expect(result.cachedResults.recentlyCleaned).toBe(0);
  });

  it("keeps a container cookie the default list protects while the container setting is off", async () => {
    const protectedState: State = {
      ...initialState,
      lists: {
        default: [
          {
            expression: "work.example",
            listType: "WHITE" as ListType,
            storeId: "default",
          },
        ],
      },
    };
    await cleanCookiesOperation(protectedState, {
      greyCleanup: false,
      ignoreOpenTabs: false,
    });
    expect(global.browser.cookies.remove).not.toHaveBeenCalled();
  });

  it("degrades gracefully when contextualIdentities.query rejects", async () => {
    when(global.browser.contextualIdentities.query)
      .calledWith(expect.any(Object))
      .mockRejectedValue(
        new Error("Contextual identities are currently disabled") as never
      );
    const result = await cleanCookiesOperation(initialState, {
      greyCleanup: false,
      ignoreOpenTabs: false,
    });
    // Cleanup still ran for the remaining stores.
    const queriedStoreIds = global.browser.cookies.getAll.mock.calls.map(
      (call: { storeId: string }[]) => call[0].storeId
    );
    expect(queriedStoreIds).toContain("firefox-default");
    expect(queriedStoreIds).toContain("firefox-private");
    expect(queriedStoreIds).not.toContain("firefox-container-9");
    expect(result).toBeDefined();
  });

  it("scrubs firefox-private results from the activity log", async () => {
    const privateCookie: browser.cookies.Cookie = {
      ...containerCookie,
      domain: "secret.example",
      storeId: "firefox-private",
    };
    when(global.browser.cookies.getAll)
      .calledWith({
        storeId: "firefox-private",
        firstPartyDomain: null,
        partitionKey: {},
      })
      .mockResolvedValue([privateCookie] as never);
    const result = await cleanCookiesOperation(initialState, {
      greyCleanup: false,
      ignoreOpenTabs: false,
    });
    expect(result.cachedResults.storeIds["firefox-private"]).toBeUndefined();
    // The container store's removals are still recorded.
    expect(result.cachedResults.storeIds["firefox-container-9"]).toHaveLength(
      1
    );
  });

  it("cleans a TCP-partitioned tracker after its top-level site closes, keeps it while open (audit bug 2)", async () => {
    const tcpCookie: browser.cookies.Cookie = {
      domain: "tracker.example",
      firstPartyDomain: "",
      hostOnly: true,
      httpOnly: false,
      name: "tcp",
      partitionKey: { topLevelSite: "https://shop.example" },
      path: "/",
      sameSite: "no_restriction",
      secure: true,
      session: false,
      storeId: "firefox-default",
      value: "x",
    };
    when(global.browser.cookies.getAll)
      .calledWith({
        storeId: "firefox-default",
        firstPartyDomain: null,
        partitionKey: {},
      })
      .mockResolvedValue([tcpCookie] as never);

    // Top-level site closed (no open tabs): the partition is cleaned, and
    // the removal echoes the exact enumerated partitionKey.
    await cleanCookiesOperation(initialState, {
      greyCleanup: false,
      ignoreOpenTabs: false,
    });
    expect(global.browser.cookies.remove).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "tcp",
        storeId: "firefox-default",
        url: "https://tracker.example/",
        partitionKey: { topLevelSite: "https://shop.example" },
        firstPartyDomain: "",
      })
    );

    // Top-level site open: the partition is protected by that tab.
    global.browser.cookies.remove.mockClear();
    when(global.browser.tabs.query)
      .calledWith(expect.any(Object))
      .mockResolvedValue([
        {
          cookieStoreId: "firefox-default",
          incognito: false,
          url: "https://shop.example/cart",
        },
      ] as never);
    await cleanCookiesOperation(initialState, {
      greyCleanup: false,
      ignoreOpenTabs: false,
    });
    const removedNames = global.browser.cookies.remove.mock.calls.map(
      (call: { name: string }[]) => call[0].name
    );
    expect(removedNames).not.toContain("tcp");
  });
});

// Site data on Firefox (audit bug 5 / issue #280): Firefox rejects the
// origins key wholesale and scopes by bare hostnames.
describe("browsingData scoping on Firefox", () => {
  const cleanReason = (
    domain: string,
    hostname: string
  ): CleanReasonObject => ({
    cached: false,
    cleanCookie: true,
    cookie: {
      domain,
      hostname,
      hostOnly: true,
      httpOnly: false,
      mainDomain: "x.example",
      name: "n",
      path: "/",
      preparedCookieDomain: `https://${hostname}/`,
      sameSite: "no_restriction",
      secure: true,
      session: false,
      storeId: "firefox-default",
      value: "v",
    },
    openTabStatus: OpenTabStatus.TabsWasNotIgnored,
    reason: ReasonClean.NoMatchedExpression,
  });

  beforeEach(() => {
    when(global.browser.browsingData.remove)
      .calledWith(expect.any(Object), expect.any(Object))
      .mockResolvedValue(undefined as never);
  });

  it("sends hostnames covering every observed subdomain, never origins", async () => {
    await cleanSiteData(
      initialState,
      SiteDataType.LOCALSTORAGE,
      [
        cleanReason("sub1.x.example", "sub1.x.example"),
        cleanReason("sub2.x.example", "sub2.x.example"),
      ],
      false
    );
    expect(global.browser.browsingData.remove).toHaveBeenCalledTimes(1);
    const [scope, dataTypes] = global.browser.browsingData.remove.mock.calls[0];
    expect(dataTypes).toEqual({ localStorage: true });
    expect(scope).not.toHaveProperty("origins");
    // Both observed subdomains plus the registrable domain and www.
    expect(scope.hostnames).toEqual(
      expect.arrayContaining([
        "sub1.x.example",
        "sub2.x.example",
        "x.example",
        "www.x.example",
      ])
    );
    // Bare hosts only — no scheme anywhere.
    for (const host of scope.hostnames) {
      expect(host).not.toMatch(/^https?:/);
    }
  });

  // #574: Firefox matches hostnames against the storage's host AND port,
  // so storage on a non-default port is only reached through "host:port".
  it("adds host:port for a marker set on a non-default port", async () => {
    const marker = cleanReason("nas.x.example", "nas.x.example");
    marker.cookie.name = "ADCPBrowsingDataCleanup";
    marker.cookie.value = "ADCPBrowsingDataCleanup:5001";
    await cleanSiteData(
      initialState,
      SiteDataType.INDEXEDDB,
      [marker, cleanReason("x.example", "x.example")],
      false
    );
    expect(global.browser.browsingData.remove).toHaveBeenCalledTimes(1);
    const [scope] = global.browser.browsingData.remove.mock.calls[0];
    expect(scope.hostnames).toEqual(
      expect.arrayContaining([
        "nas.x.example",
        "nas.x.example:5001",
        "x.example",
        "x.example:5001",
      ])
    );
  });

  it("names the tab's port and every marker's port in a manual site wipe", async () => {
    // The manual wipe shows a notification on success, titled with the
    // manifest version.
    when(global.browser.runtime.getManifest)
      .calledWith()
      .mockReturnValue({ version: "1.0.0" } as never);
    when(global.browser.cookies.getAll)
      .calledWith({
        domain: "x.example",
        firstPartyDomain: null,
        name: "ADCPBrowsingDataCleanup",
        storeId: "firefox-default",
      })
      .mockResolvedValue([
        {
          domain: "x.example",
          name: "ADCPBrowsingDataCleanup",
          value: "ADCPBrowsingDataCleanup:5000",
        },
        {
          domain: "nas.x.example",
          name: "ADCPBrowsingDataCleanup",
          value: "ADCPBrowsingDataCleanup:5001",
        },
      ] as never);
    const ok = await clearSiteDataForThisDomain(
      initialState,
      SiteDataType.LOCALSTORAGE,
      "x.example",
      "8080",
      "firefox-default"
    );
    expect(ok).toBe(true);
    const [scope] = global.browser.browsingData.remove.mock.calls[0];
    expect(scope.hostnames).toEqual(
      expect.arrayContaining([
        "x.example",
        "x.example:8080",
        "x.example:5000",
        "nas.x.example",
        "nas.x.example:5001",
      ])
    );
  });

  it("skips cache cleanup entirely (not host-scopable on Firefox)", async () => {
    const result = await otherBrowsingDataCleanup(initialState, [
      cleanReason("sub1.x.example", "sub1.x.example"),
    ]);
    // initialState has cacheCleanup true, yet no cache removal happens.
    expect(result).toBeDefined();
    expect(result?.[SiteDataType.CACHE]).toBeUndefined();
    for (const call of global.browser.browsingData.remove.mock.calls) {
      expect(call[1]).not.toHaveProperty("cache");
      expect(call[0]).not.toHaveProperty("origins");
    }
  });

  it("never sends Chrome's cacheStorage or fileSystems keys", async () => {
    // Every type on (initialState): IndexedDB and service workers go out
    // as their own keys only; Gecko rejects keys it does not know (#464).
    await otherBrowsingDataCleanup(initialState, [
      cleanReason("sub1.x.example", "sub1.x.example"),
    ]);
    expect(global.browser.browsingData.remove).toHaveBeenCalled();
    for (const call of global.browser.browsingData.remove.mock.calls) {
      expect(call[1]).not.toHaveProperty("cacheStorage");
      expect(call[1]).not.toHaveProperty("fileSystems");
    }
  });

  it("surfaces a failing dataType removal as a notification", async () => {
    when(global.browser.browsingData.remove)
      .calledWith(expect.any(Object), expect.any(Object))
      .mockRejectedValue(new Error("browsingData exploded") as never);
    const cleaned = await cleanSiteData(
      initialState,
      SiteDataType.INDEXEDDB,
      [cleanReason("sub1.x.example", "sub1.x.example")],
      false
    );
    expect(cleaned).toEqual([]);
    expect(global.browser.notifications.create).toHaveBeenCalled();
  });
});

// Cross-store guard (issue #281): browsingData wipes are container-blind,
// so a hostname protected in ANY store must stay out of the scope list.
describe("cross-store storage-wipe guard", () => {
  const defaultStoreReason = (
    storeId = "firefox-default"
  ): CleanReasonObject => ({
    cached: false,
    cleanCookie: true,
    cookie: {
      domain: "work.example",
      hostname: "work.example",
      hostOnly: true,
      httpOnly: false,
      mainDomain: "work.example",
      name: "n",
      path: "/",
      preparedCookieDomain: "https://work.example/",
      sameSite: "no_restriction",
      secure: true,
      session: false,
      storeId,
      value: "v",
    },
    openTabStatus: OpenTabStatus.TabsWasNotIgnored,
    reason: ReasonClean.NoMatchedExpression,
  });
  const keptIn = (storeId: string, extra: Partial<Expression> = {}): State => ({
    ...initialState,
    lists: {
      [storeId]: [
        {
          expression: "work.example",
          listType: "WHITE" as ListType,
          storeId,
          ...extra,
        },
      ],
    },
  });
  /** The cookieStoreId of every removal so far, "none" where there was none. */
  const removalStores = (): string[] =>
    global.browser.browsingData.remove.mock.calls.map(
      (call: { cookieStoreId?: string }[]) => call[0].cookieStoreId ?? "none"
    );

  beforeEach(() => {
    when(global.browser.browsingData.remove)
      .calledWith(expect.any(Object), expect.any(Object))
      .mockResolvedValue(undefined as never);
  });

  // #281 kept every store's storage while any container kept the domain,
  // on the belief that Firefox could not limit a storage wipe to one
  // store. It can for localStorage and IndexedDB (#504), so those wipes
  // now stay in the cookie's own store and ask only that store.
  it("wipes the default store's localStorage of a domain kept only in another container, there only (#504)", async () => {
    const cleaned = await cleanSiteData(
      keptIn("firefox-container-5"),
      SiteDataType.LOCALSTORAGE,
      [defaultStoreReason()],
      false
    );
    expect(cleaned).toEqual(["work.example"]);
    expect(removalStores()).toEqual(["firefox-default"]);
  });

  it("keeps service-worker data of a domain kept only in another container (no per-store removal)", async () => {
    const cleaned = await cleanSiteData(
      keptIn("firefox-container-5"),
      SiteDataType.SERVICEWORKERS,
      [defaultStoreReason()],
      false
    );
    expect(cleaned).toEqual([]);
    expect(global.browser.browsingData.remove).not.toHaveBeenCalled();
  });

  it("keeps a container's IndexedDB that the container's own list keeps", async () => {
    const state = keptIn("firefox-container-5");
    const cleaned = await cleanSiteData(
      {
        ...state,
        settings: {
          ...state.settings,
          contextualIdentities: { name: "contextualIdentities", value: true },
        },
      },
      SiteDataType.INDEXEDDB,
      [defaultStoreReason("firefox-container-5")],
      false
    );
    expect(cleaned).toEqual([]);
    expect(global.browser.browsingData.remove).not.toHaveBeenCalled();
  });

  it("asks the Default list for a container while separate container lists are off", async () => {
    // The container's own list is not applied, so it keeps nothing...
    let cleaned = await cleanSiteData(
      keptIn("firefox-container-5"),
      SiteDataType.LOCALSTORAGE,
      [defaultStoreReason("firefox-container-5")],
      false
    );
    expect(cleaned).toEqual(["work.example"]);
    expect(removalStores()).toEqual(["firefox-container-5"]);
    // ...and the Default list keeps the container's storage.
    global.browser.browsingData.remove.mockClear();
    cleaned = await cleanSiteData(
      keptIn("default"),
      SiteDataType.LOCALSTORAGE,
      [defaultStoreReason("firefox-container-5")],
      false
    );
    expect(cleaned).toEqual([]);
    expect(global.browser.browsingData.remove).not.toHaveBeenCalled();
  });

  it("wipes the default store's localStorage of a domain open only in another container's tab", async () => {
    const cleaned = await cleanSiteData(
      initialState,
      SiteDataType.LOCALSTORAGE,
      [defaultStoreReason()],
      false,
      { "firefox-container-2": ["work.example"] }
    );
    expect(cleaned).toEqual(["work.example"]);
    expect(removalStores()).toEqual(["firefox-default"]);
  });

  it("keeps localStorage of a domain open in a tab of the same store", async () => {
    const cleaned = await cleanSiteData(
      initialState,
      SiteDataType.LOCALSTORAGE,
      [defaultStoreReason()],
      false,
      { "firefox-default": ["work.example"] }
    );
    expect(cleaned).toEqual([]);
    expect(global.browser.browsingData.remove).not.toHaveBeenCalled();
  });

  it("keeps service-worker data of a domain open in another container's tab", async () => {
    const cleaned = await cleanSiteData(
      initialState,
      SiteDataType.SERVICEWORKERS,
      [defaultStoreReason()],
      false,
      { "firefox-container-2": ["work.example"] }
    );
    expect(cleaned).toEqual([]);
    expect(global.browser.browsingData.remove).not.toHaveBeenCalled();
  });

  it("counts only the sites of the same store that embed the domain", async () => {
    const everyStore = new Set(["work.example"]);
    // Embedded by an open site of another store only.
    let cleaned = await cleanSiteData(
      initialState,
      SiteDataType.LOCALSTORAGE,
      [defaultStoreReason()],
      false,
      {},
      everyStore,
      new Map([["firefox-default", new Set<string>()]])
    );
    expect(cleaned).toEqual(["work.example"]);
    // Embedded by an open site of the same store.
    global.browser.browsingData.remove.mockClear();
    cleaned = await cleanSiteData(
      initialState,
      SiteDataType.LOCALSTORAGE,
      [defaultStoreReason()],
      false,
      {},
      everyStore,
      new Map([["firefox-default", everyStore]])
    );
    expect(cleaned).toEqual([]);
    // Without a set for the store, every store's set counts.
    cleaned = await cleanSiteData(
      initialState,
      SiteDataType.LOCALSTORAGE,
      [defaultStoreReason()],
      false,
      {},
      everyStore
    );
    expect(cleaned).toEqual([]);
    expect(global.browser.browsingData.remove).not.toHaveBeenCalled();
  });

  it("still wipes when the other store's match marks this type for cleaning", async () => {
    const state: State = {
      ...initialState,
      lists: {
        "firefox-container-5": [
          {
            cleanSiteData: [SiteDataType.LOCALSTORAGE],
            expression: "work.example",
            listType: "WHITE" as ListType,
            storeId: "firefox-container-5",
          },
        ],
      },
    };
    const cleaned = await cleanSiteData(
      state,
      SiteDataType.LOCALSTORAGE,
      [defaultStoreReason()],
      false
    );
    expect(cleaned).toEqual(["work.example"]);
    expect(global.browser.browsingData.remove).toHaveBeenCalledTimes(1);
  });

  it("still wipes service-worker data when the other store's match marks it for cleaning", async () => {
    const cleaned = await cleanSiteData(
      keptIn("firefox-container-5", {
        cleanSiteData: [SiteDataType.SERVICEWORKERS],
      }),
      SiteDataType.SERVICEWORKERS,
      [defaultStoreReason()],
      false
    );
    expect(cleaned).toEqual(["work.example"]);
    expect(removalStores()).toEqual(["none"]);
  });

  it("wipes the store's own data when its own match marks this type for cleaning", async () => {
    const cleaned = await cleanSiteData(
      keptIn("default", { cleanSiteData: [SiteDataType.INDEXEDDB] }),
      SiteDataType.INDEXEDDB,
      [defaultStoreReason()],
      false
    );
    expect(cleaned).toEqual(["work.example"]);
    expect(removalStores()).toEqual(["firefox-default"]);
  });

  it("passes cookieStoreId for localStorage and IndexedDB only, never for the private store", async () => {
    for (const type of [
      SiteDataType.LOCALSTORAGE,
      SiteDataType.INDEXEDDB,
      SiteDataType.SERVICEWORKERS,
      SiteDataType.PLUGINDATA,
    ]) {
      await cleanSiteData(initialState, type, [defaultStoreReason()], false);
    }
    await cleanSiteData(
      initialState,
      SiteDataType.LOCALSTORAGE,
      [defaultStoreReason("firefox-private")],
      false
    );
    expect(removalStores()).toEqual([
      "firefox-default",
      "firefox-default",
      "none",
      "none",
      "none",
    ]);
  });

  it("makes one removal per store", async () => {
    const cleaned = await cleanSiteData(
      initialState,
      SiteDataType.LOCALSTORAGE,
      [
        defaultStoreReason(),
        defaultStoreReason("firefox-container-5"),
        defaultStoreReason("firefox-private"),
      ],
      false
    );
    expect(cleaned).toEqual(["work.example", "work.example", "work.example"]);
    expect(removalStores()).toEqual([
      "firefox-default",
      "firefox-container-5",
      "none",
    ]);
  });

  describe("siteDataWipeStore()", () => {
    it("limits localStorage and IndexedDB to the default store or a container", () => {
      for (const type of [SiteDataType.LOCALSTORAGE, SiteDataType.INDEXEDDB]) {
        expect(siteDataWipeStore(type, "firefox-default")).toBe(
          "firefox-default"
        );
        expect(siteDataWipeStore(type, "firefox-container-3")).toBe(
          "firefox-container-3"
        );
      }
    });

    it("leaves the private store and the other types unlimited", () => {
      expect(
        siteDataWipeStore(SiteDataType.LOCALSTORAGE, "firefox-private")
      ).toBeUndefined();
      expect(siteDataWipeStore(SiteDataType.LOCALSTORAGE, "")).toBeUndefined();
      for (const type of [
        SiteDataType.SERVICEWORKERS,
        SiteDataType.PLUGINDATA,
        SiteDataType.CACHE,
      ]) {
        expect(siteDataWipeStore(type, "firefox-default")).toBeUndefined();
      }
    });
  });

  describe("isDomainProtectedInStore()", () => {
    it("ignores blank domains", () => {
      expect(
        isDomainProtectedInStore(
          keptIn("default"),
          "firefox-default",
          {},
          " ",
          SiteDataType.LOCALSTORAGE
        )
      ).toBe(false);
    });

    it("protects any host of a site open in the store's tab", () => {
      expect(
        isDomainProtectedInStore(
          initialState,
          "firefox-default",
          { "firefox-default": ["work.example"] },
          "cdn.work.example",
          SiteDataType.LOCALSTORAGE
        )
      ).toBe(true);
    });
  });
});

describe("per-tab cookie lookups on Firefox (#474)", () => {
  // A Firefox tab names its own store, private windows included; the
  // Chrome incognito fallback must never replace it.
  const privateTab = {
    active: true,
    cookieStoreId: "firefox-private",
    highlighted: false,
    incognito: true,
    index: 0,
    pinned: false,
    url: "https://private.example",
    windowId: 1,
  } as browser.tabs.Tab;
  const queriedStoreIds = (): (string | undefined)[] =>
    global.browser.cookies.getAll.mock.calls.map(
      (call: { storeId?: string }[]) => call[0].storeId
    );

  beforeEach(() => {
    global.browser.cookies.getAll.mockResolvedValue([] as never);
    // The manual delete ends with a notification that names the version.
    when(global.browser.runtime.getManifest)
      .calledWith()
      .mockReturnValue({ version: "0.12.34" });
    when(global.browser.notifications.create)
      .calledWith(expect.any(String), expect.any(Object))
      .mockResolvedValue("testID" as never);
  });

  it("counts a private tab's cookies in firefox-private", async () => {
    await getAllCookiesForDomain(initialState, privateTab);
    expect(queriedStoreIds().length).toBeGreaterThan(0);
    expect(queriedStoreIds().every((id) => id === "firefox-private")).toBe(
      true
    );
  });

  it("counts a container tab's cookies in its container", async () => {
    await getAllCookiesForDomain(initialState, {
      ...privateTab,
      cookieStoreId: "firefox-container-9",
      incognito: false,
    });
    expect(queriedStoreIds().length).toBeGreaterThan(0);
    expect(queriedStoreIds().every((id) => id === "firefox-container-9")).toBe(
      true
    );
  });

  it("deletes a private tab's site cookies from firefox-private", async () => {
    await clearCookiesForThisDomain(initialState, privateTab);
    expect(queriedStoreIds().length).toBeGreaterThan(0);
    expect(queriedStoreIds().every((id) => id === "firefox-private")).toBe(
      true
    );
  });
});

describe("clearCookieTypeSiteData() on Firefox", () => {
  it("never clears cookie-type site data: Firefox scopes by hostname and keeps no such record", async () => {
    global.browser.cookies.getAll.mockClear();
    global.browser.browsingData.remove.mockClear();
    expect(
      await clearCookieTypeSiteData(
        ["www.ebay.com.au"],
        "firefox-default",
        false,
        initialState,
        false
      )
    ).toEqual([]);
    expect(
      await clearCookieTypeSiteData(
        ["www.ebay.com.au"],
        "0",
        false,
        initialState,
        false
      )
    ).toEqual([]);
    expect(global.browser.cookies.getAll).not.toHaveBeenCalled();
    expect(global.browser.browsingData.remove).not.toHaveBeenCalled();
  });
});
