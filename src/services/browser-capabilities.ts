/**
 * Part of Auto-Delete Cookies for Privacy, a fork of Cookie AutoDelete.
 * Copyright (c) 2017-2022 Kenny Do and CAD Team; fork changes (c) 2026 j127.
 * Licensed under MIT (see LICENSE).
 */

/**
 * Build-time browser identity and the static per-browser capability map.
 *
 * Store artifacts are per-browser, so browser identity is a compile-time
 * fact (`__BROWSER__`, injected by scripts/build.ts), never runtime
 * detection — no runtime.getBrowserInfo, no UA sniffing, no API
 * duck-typing in shared code paths. Code that must diverge per browser
 * branches on this map, which keeps every platform difference documented
 * in one place and lets tests assert both sides of each branch.
 *
 * The one exception is ./system-details.ts, which reads getBrowserInfo,
 * userAgentData and the user-agent string only to DISPLAY the browser and
 * OS on the Support page for bug reports. Nothing branches on those values.
 */

import { SiteDataType } from "@/typings/enums";

export type BrowserTarget = "chrome" | "firefox";

/** browsingData types that only ride along with a site-data setting. */
export type ExtraRemovalType = "cacheStorage" | "fileSystems";

export interface BrowserCapabilities {
  /**
   * Which scoping key browsingData.remove accepts for per-site cleanup:
   * Chrome takes `origins` (full origins, scheme + host + port); Firefox
   * rejects `origins` outright and takes `hostnames` (bare hosts, exact
   * match — no subdomain expansion).
   */
  browsingDataScoping: "origins" | "hostnames";
  /**
   * Whether cache removal can be scoped to specific sites. Firefox can
   * only clear cache globally, so per-domain cleanup must exclude the
   * cache type there.
   */
  cacheHostScopable: boolean;
  /**
   * First-Party Isolation support: on Firefox every cookies.getAll that
   * enumerates across sites must pass `firstPartyDomain: null` (match any
   * FPD) or the call rejects under FPI. Chrome has no such key.
   */
  supportsFirstPartyDomain: boolean;
  /** Container tabs (contextualIdentities API) — Firefox only. */
  supportsContextualIdentities: boolean;
  /**
   * Cookie-store id scheme: Chrome uses "0" (default) / "1" (incognito);
   * Firefox uses "firefox-default" / "firefox-private" /
   * "firefox-container-<n>".
   */
  storeIdScheme: "chrome" | "firefox";
  /**
   * Extra browsingData types removed together with one of the extension's
   * site-data types. Chrome keeps Cache API data (`cacheStorage`) and File
   * System / origin private file system data (`fileSystems`) under keys of
   * their own that no setting named, so no cleanup ever removed them
   * (issue #464). They ride along with service workers, the Cache API's
   * main user, and with IndexedDB, as the other place sites keep
   * databases. Firefox has no per-site equivalent and must never receive
   * these keys.
   */
  extraRemovalTypes: Partial<Record<SiteDataType, ExtraRemovalType[]>>;
  /**
   * Whether cookies.remove tells a miss from a removal. Firefox resolves
   * null when no cookie matched the details. Chrome resolves with the
   * details it was given whether or not a cookie was deleted, so a silent
   * miss (a scheme-bound cookie removed through the other scheme's URL,
   * #464) looks like a removal there; cleanup re-reads the store to see
   * which cookies are really gone.
   */
  cookieRemoveReportsMisses: boolean;
  /**
   * Whether a browsingData storage removal only reaches the storage of the
   * hosts it names, whatever partition that storage sits in. Firefox's
   * `hostnames` match a storage's own host: naming the top-level site
   * leaves the storage of its cross-site frames alone (it is kept under
   * the frame's host, partitioned under the site), and naming a frame's
   * host clears that host's storage in every partition and as a site of
   * its own (issue #504). So on Firefox each cross-site frame host gets a
   * marker cookie of its own, and cleanup has to check where else that
   * host is in use before it wipes it.
   */
  storageRemovalIgnoresPartitions: boolean;
  /**
   * The site-data types whose browsingData removal can be limited to one
   * cookie store (a container, or no container) with `cookieStoreId`.
   * Firefox honors it for localStorage and IndexedDB and rejects it for
   * the others ("Firefox does not support clearing serviceWorkers with
   * 'cookieStoreId'"), checked on Firefox 158 (#504). Chrome has no
   * per-store scoping. See siteDataWipeStore for the private store.
   */
  storeScopedSiteDataTypes: ReadonlyArray<SiteDataType>;
  /**
   * Whether tabs.onUpdated.addListener takes a filter naming the tab
   * properties to report (`{ properties: [...] }`). Firefox does, and then
   * never wakes the background for the other changes; Chrome takes no
   * second argument (#643). Firefox for Android, which runs the Firefox
   * build, ignores or rejects it (bug 1713819), so addTabUpdatedListener
   * also checks hasWindowsApi() before passing it.
   */
  supportsTabUpdateFilter: boolean;
  /**
   * Whether hosts get the marker cookie, and cleaned sites the `cookies`
   * browsingData removal (clearCookieTypeSiteData), even while no site-data
   * type is set to be cleaned (#655). Brave, which runs the Chrome build,
   * keeps each container in a storage partition no extension API can see:
   * cookies.getAll never returns its cookies. Only a browsingData removal
   * with no partition set reaches them, because Brave repeats it in every
   * container (brave/brave-core#36600). With cookies-only cleaning there
   * was no such removal, so container cookies stayed for good. Firefox
   * enumerates every container's cookies itself and keeps its markers for
   * site-data cleaning only.
   */
  markersWithoutSiteData: boolean;
}

export const CAPABILITIES: Record<BrowserTarget, BrowserCapabilities> = {
  chrome: {
    browsingDataScoping: "origins",
    cacheHostScopable: true,
    supportsFirstPartyDomain: false,
    supportsContextualIdentities: false,
    storeIdScheme: "chrome",
    extraRemovalTypes: {
      [SiteDataType.SERVICEWORKERS]: ["cacheStorage"],
      [SiteDataType.INDEXEDDB]: ["fileSystems"],
    },
    cookieRemoveReportsMisses: false,
    storageRemovalIgnoresPartitions: false,
    storeScopedSiteDataTypes: [],
    supportsTabUpdateFilter: false,
    markersWithoutSiteData: true,
  },
  firefox: {
    browsingDataScoping: "hostnames",
    cacheHostScopable: false,
    supportsFirstPartyDomain: true,
    supportsContextualIdentities: true,
    storeIdScheme: "firefox",
    extraRemovalTypes: {},
    cookieRemoveReportsMisses: true,
    storageRemovalIgnoresPartitions: true,
    storeScopedSiteDataTypes: [
      SiteDataType.LOCALSTORAGE,
      SiteDataType.INDEXEDDB,
    ],
    supportsTabUpdateFilter: true,
    markersWithoutSiteData: false,
  },
};

/** The browser this artifact was built for. */
export const CURRENT_BROWSER: BrowserTarget = __BROWSER__;

/** The capability map of the browser this artifact was built for. */
export const browserCapabilities: BrowserCapabilities =
  CAPABILITIES[CURRENT_BROWSER];

/*
 * Runtime API presence: the one place shared code checks whether an API
 * exists instead of reading the build-time map above. The Firefox artifact
 * is a single package for Firefox desktop and Firefox for Android (#534),
 * and Android lacks APIs desktop has: contextualIdentities is undefined
 * from Firefox for Android 138 on (and did nothing before), and there are
 * no context menus and no windows API. The map says what the build is for;
 * these say whether the browser running it has the API at all.
 */

/**
 * Whether container tabs can be used here: a build with container support
 * running in a browser that has the contextualIdentities API.
 */
export const hasContainerApi = (): boolean =>
  browserCapabilities.supportsContextualIdentities &&
  browser.contextualIdentities !== undefined;

/** Whether the browser has context menus (Firefox for Android does not). */
export const hasContextMenuApi = (): boolean =>
  browser.contextMenus !== undefined;

/**
 * Whether the browser offers extension sync storage (#587). Both desktop
 * browsers do; the check keeps the sync switch hidden anywhere it's missing.
 *
 * Firefox for Android has storage.sync, but it only stores locally: nothing
 * reaches the Mozilla account (MDN's compatibility data says so, Android's
 * sync engines have none for extension storage, and Mozilla's bug 1625257
 * is still open). Offering the switch there would show "Last synced" while
 * nothing leaves the phone, so the windows API, which only Android lacks,
 * hides it there too. Revisit if that bug is fixed.
 */
export const hasSyncStorageApi = (): boolean =>
  browser.storage !== undefined &&
  browser.storage.sync !== undefined &&
  hasWindowsApi();

/**
 * Whether the browser has the windows API. Firefox for Android does not:
 * it has no windows and no toolbar, so there is nothing to pin the
 * extension to and private browsing ends with the last private tab.
 */
export const hasWindowsApi = (): boolean => browser.windows !== undefined;
