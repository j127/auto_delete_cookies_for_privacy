/**
 * Copyright (c) 2017-2022 Kenny Do and CAD Team (https://github.com/Cookie-AutoDelete/Cookie-AutoDelete/graphs/contributors)
 * Licensed under MIT (https://github.com/Cookie-AutoDelete/Cookie-AutoDelete/blob/3.X.X-Branch/LICENSE)
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

import { SettingID } from "@/typings/enums";
import AlarmEvents from "./alarm-events";
import {
  checkIfProtected,
  showNumberOfCookiesInIcon,
} from "./browser-action-service";
import { browserCapabilities } from "./browser-capabilities";
import { isFirstPartyIsolationOn } from "./first-party-isolation";
import {
  ADCPCOOKIENAME,
  adcpLog,
  createPartialTabInfo,
  extractMainDomain,
  getAllCookiesForDomain,
  getExactHostname,
  getHostname,
  getPort,
  getSetting,
  hasSiteDataCleanupEnabled,
  isAWebpage,
  isMarkerCookieFor,
  markerCookieValue,
  needsSiteDataMarkers,
  topLevelSiteOf,
  uid,
  withAllPartitions,
  withAnyFirstPartyDomain,
} from "./libs";
import RecentCleanup from "./recent-cleanup";
import { CoalescedSessionWrite } from "./session-write";
import StoreUser from "./store-user";

/** Whether url is a web page the browser can store site data for. */
const isHttpUrl = (url: string): boolean => /^https?:\/\//i.test(url);

export default class TabEvents extends StoreUser {
  public static onTabDiscarded(
    tabId: number,
    changeInfo: browser.tabs.TabChangeInfo,
    tab: browser.tabs.Tab
  ): void {
    if (getSetting(StoreUser.store.getState(), SettingID.CLEAN_DISCARDED)) {
      const debug = getSetting(
        StoreUser.store.getState(),
        SettingID.DEBUG_MODE
      ) as boolean;
      const partialTabInfo = createPartialTabInfo(tab);
      // Truncate ChangeInfo.favIconUrl as we have no use for it in debug.
      if (changeInfo.favIconUrl && debug) {
        changeInfo.favIconUrl = "***";
      }
      if (changeInfo.discarded || tab.discarded) {
        adcpLog(
          {
            msg: "TabEvents.onTabDiscarded: Tab was discarded.  Executing cleanFromTabEvents",
            x: { tabId, changeInfo, partialTabInfo },
          },
          debug
        );
        TabEvents.cleanFromTabEvents();
      } else {
        adcpLog(
          {
            msg: "TabEvents.onTabDiscarded:  Tab was not discarded.",
            x: { tabId, changeInfo, partialTabInfo },
          },
          debug
        );
      }
    }
  }
  public static onTabUpdate(
    tabId: number,
    changeInfo: browser.tabs.TabChangeInfo,
    tab: browser.tabs.Tab
  ): void {
    if (tab.status === "complete") {
      const debug = getSetting(
        StoreUser.store.getState(),
        SettingID.DEBUG_MODE
      ) as boolean;
      const partialTabInfo = createPartialTabInfo(tab);
      // Truncate ChangeInfo.favIconUrl as we have no use for it in debug.
      if (changeInfo.favIconUrl && debug) {
        changeInfo.favIconUrl = "***";
      }
      if (!TabEvents.pendingTabUpdates.has(tabId)) {
        TabEvents.pendingTabUpdates.set(tabId, tab);
        adcpLog(
          {
            msg: "TabEvents.onTabUpdate: action delay has been set for ~750 ms.",
            x: { tabId, changeInfo, partialTabInfo },
          },
          debug
        );
        setTimeout(() => {
          adcpLog(
            {
              msg: "TabEvents.onTabUpdate: actions will now commence.",
              x: { tabId, changeInfo, partialTabInfo },
            },
            debug
          );
          const latestTab = TabEvents.pendingTabUpdates.get(tabId);
          TabEvents.pendingTabUpdates.delete(tabId);
          if (latestTab) TabEvents.getAllCookieActions(latestTab);
          adcpLog(
            {
              msg: "TabEvents.onTabUpdate: actions have been processed and flag cleared.",
            },
            debug
          );
        }, 750);
      } else {
        // Refresh the stored tab so the flush uses the newest snapshot.
        TabEvents.pendingTabUpdates.set(tabId, tab);
        adcpLog(
          {
            msg: "TabEvents.onTabUpdate: actions delay is pending already for this tab.",
            x: { tabId, changeInfo, partialTabInfo },
          },
          debug
        );
      }
    }
  }

  public static onDomainChange(
    tabId: number,
    changeInfo: browser.tabs.TabChangeInfo,
    tab: browser.tabs.Tab
  ): void {
    const debug = getSetting(
      StoreUser.store.getState(),
      SettingID.DEBUG_MODE
    ) as boolean;
    if (tab.status === "complete") {
      const partialTabInfo = createPartialTabInfo(tab);
      const mainDomain = extractMainDomain(getHostname(tab.url));
      // Truncate ChangeInfo.favIconUrl as we have no use for it in debug.
      if (changeInfo.favIconUrl && debug) {
        changeInfo.favIconUrl = "***";
      }
      if (TabEvents.tabToDomain[tabId] === undefined && mainDomain !== "") {
        adcpLog(
          {
            msg: "TabEvents.onDomainChange: First mainDomain set.",
            x: { tabId, changeInfo, mainDomain, partialTabInfo },
          },
          debug
        );
        TabEvents.tabToDomain[tabId] = mainDomain;
        TabEvents.persistTabToDomain();
      } else if (
        TabEvents.tabToDomain[tabId] !== mainDomain &&
        (mainDomain !== "" ||
          tab.url === "about:blank" ||
          tab.url === "about:home" ||
          tab.url === "about:newtab" ||
          tab.url === "chrome://newtab/")
      ) {
        const oldMainDomain = TabEvents.tabToDomain[tabId];
        TabEvents.tabToDomain[tabId] = mainDomain;
        TabEvents.persistTabToDomain();
        RecentCleanup.noteTabDomainLeft(oldMainDomain);
        if (
          getSetting(StoreUser.store.getState(), SettingID.CLEAN_DOMAIN_CHANGE)
        ) {
          if (oldMainDomain === "") {
            adcpLog(
              {
                msg: "TabEvents.onDomainChange: mainDomain has changed, but previous domain may have been a blank or new tab.  Not executing domainChangeCleanup",
                x: { tabId, changeInfo, partialTabInfo },
              },
              debug
            );
            return;
          }
          adcpLog(
            {
              msg: "TabEvents.onDomainChange: mainDomain has changed.  Executing domainChangeCleanup",
              x: {
                tabId,
                changeInfo,
                oldMainDomain,
                mainDomain,
                partialTabInfo,
              },
            },
            debug
          );
          TabEvents.cleanFromTabEvents();
        } else {
          adcpLog(
            {
              msg: "TabEvents.onDomainChange: mainDomain has changed, but cleanOnDomainChange is not enabled.  Not cleaning.",
              x: {
                tabId,
                changeInfo,
                oldMainDomain,
                mainDomain,
                partialTabInfo,
              },
            },
            debug
          );
        }
      } else {
        adcpLog(
          {
            msg: "TabEvents.onDomainChange: mainDomain has not changed yet.",
            x: { tabId, changeInfo, mainDomain, partialTabInfo },
          },
          debug
        );
      }
    }
  }

  public static onDomainChangeRemove(
    tabId: number,
    removeInfo: {
      windowId: number;
      isWindowClosing: boolean;
    }
  ): void {
    adcpLog(
      {
        msg: "TabEvents.onDomainChangeRemove: Tab was closed.  Removing old tabToDomain info.",
        x: { tabId, mainDomain: TabEvents.tabToDomain[tabId], removeInfo },
      },
      getSetting(StoreUser.store.getState(), SettingID.DEBUG_MODE) as boolean
    );
    RecentCleanup.noteTabDomainLeft(TabEvents.tabToDomain[tabId]);
    delete TabEvents.tabToDomain[tabId];
    TabEvents.persistTabToDomain();
  }

  public static cleanFromTabEvents = async (): Promise<void> => {
    const debug = getSetting(
      StoreUser.store.getState(),
      SettingID.DEBUG_MODE
    ) as boolean;
    if (getSetting(StoreUser.store.getState(), SettingID.ACTIVE_MODE)) {
      const alarm = await browser.alarms.get("activeModeAlarm");
      if (!alarm || (alarm.name && alarm.name !== "activeModeAlarm")) {
        adcpLog(
          {
            msg: "TabEvents.cleanFromTabEvents:  No Alarms detected.  Creating alarm for cleaning...",
          },
          debug
        );
        await AlarmEvents.createActiveModeAlarm();
      } else {
        adcpLog(
          {
            msg: "TabEvents.cleanFromTabEvents:  An alarm for cleaning was created already.  Cleaning will commence soon.",
            x: alarm,
          },
          debug
        );
      }
    }
  };

  public static getAllCookieActions = async (
    tab: browser.tabs.Tab
  ): Promise<void> => {
    if (!tab.url || tab.url === "") return;
    if (tab.url.startsWith("about:") || tab.url.startsWith("chrome:")) return;
    const debug = getSetting(
      StoreUser.store.getState(),
      SettingID.DEBUG_MODE
    ) as boolean;
    const partialTabInfo = createPartialTabInfo(tab);
    const cookies = await getAllCookiesForDomain(
      StoreUser.store.getState(),
      tab
    );

    if (!cookies) {
      adcpLog(
        {
          msg: "TabEvents.getAllCookieActions: Libs.getAllCookiesForDomain returned undefined.  Skipping Cookie Actions.",
          x: { partialTabInfo },
        },
        debug
      );
      return;
    }

    const internalCookies = cookies.filter((c) => {
      return c.name === ADCPCOOKIENAME;
    });

    // The marker belongs to the tab's EXACT host. getAllCookiesForDomain
    // looks up the www-stripped host and its subdomains, so a marker on
    // some other host of the site (a frame's, say) must not count as this
    // host's own.
    const exactHost = getExactHostname(tab.url);
    // Each port the host is used on gets a marker of its own (#574).
    const port = getPort(tab.url);
    // Chrome tabs carry no cookieStoreId, so an incognito tab's marker
    // used to land in the REGULAR store (cookies.set's default): a hidden,
    // year-long record of a private visit that also surfaced in the
    // cleanup log. Chrome cannot clear incognito storage per site anyway,
    // so those tabs get no marker. Firefox private tabs name their own
    // in-memory store and keep theirs.
    const unnamedPrivateStore =
      tab.incognito === true && tab.cookieStoreId === undefined;
    // On the Chrome build the page's host gets its marker with cookies-only
    // cleaning too: its removal gets the site's `cookies` browsingData
    // removal run, which is what reaches cookies in Brave's containers
    // (#655). A Brave container tab looks like a regular tab, so the
    // marker lands in the regular store.
    if (
      !unnamedPrivateStore &&
      exactHost !== "" &&
      needsSiteDataMarkers(StoreUser.store.getState()) &&
      isAWebpage(tab.url) &&
      !tab.url.startsWith("file:")
    ) {
      await TabEvents.ensureSiteDataMarker(
        {
          firstPartyDomain: extractMainDomain(getHostname(tab.url)),
          host: exactHost,
          port,
          storeId: tab.cookieStoreId,
          url: tab.url,
        },
        async () =>
          internalCookies.some((c) =>
            isMarkerCookieFor(c, exactHost, undefined, port)
          ),
        debug
      );
    }
    // Filter out cookie(s) that were set by this extension.
    const cookieLength = cookies.length - internalCookies.length;
    if (cookies.length !== cookieLength) {
      adcpLog(
        {
          msg: "TabEvents.getAllCookieActions:  New Cookie Count after filtering out cookie set by extension",
          x: { preFilterCount: cookies.length, newCookieCount: cookieLength },
        },
        debug
      );
    }
    adcpLog(
      {
        msg: "TabEvents.getAllCookieActions: executing checkIfProtected to update Icons and Title.",
      },
      debug
    );
    await checkIfProtected(StoreUser.store.getState(), tab, cookieLength);

    if (getSetting(StoreUser.store.getState(), SettingID.NUM_COOKIES_ICON)) {
      adcpLog(
        {
          msg: "TabEvents.getAllCookieActions: executing showNumberOfCookiesInIcon.",
        },
        debug
      );
      showNumberOfCookiesInIcon(tab, cookieLength);
    }
  };
  /**
   * webRequest.onResponseStarted for main_frame and sub_frame (#464).
   * Storage belongs to the exact origin that wrote it, and cleanup only
   * reaches hosts that own a cookie. A site's other pages and its
   * same-site frames (sign-in and device-check frames on subdomains)
   * usually keep their cookies on the parent domain, so their storage was
   * never cleaned. Each such host now gets the marker cookie as it loads,
   * and cleanup treats it like any cookie: keep rules, open tabs, and
   * keep-until-restart cleanup all apply per host.
   *
   * Cross-site frames are left alone on Chrome: their storage is
   * partitioned under the top-level site, and Chrome clears it together
   * with that site's own origins. Private windows are left alone too, so a
   * private visit is never written down anywhere.
   *
   * Firefox clears storage by host and only for the hosts it is given, so
   * a cross-site frame's storage stayed for good unless the frame's host
   * also owned a cookie (#504: a YouTube player in a Reddit page). There
   * the frame's host gets a marker as well, partitioned under the
   * top-level site like the frame's storage. Cleanup protects a
   * partitioned cookie while its top-level site is open, so the marker
   * goes, and the storage with it, once the embedding site is closed.
   * Under First-Party Isolation cookies are not partitioned this way, and
   * cross-site frames stay without a marker.
   */
  public static onFrameResponse = async (
    details: browser.webRequest.FrameResponseDetails
  ): Promise<void> => {
    const isMainFrame = details.type === "main_frame";
    if (details.tabId < 0) return;
    if (!isMainFrame && details.type !== "sub_frame") return;
    if (details.frameType === "fenced_frame") return;
    if (details.incognito === true) return;
    if (!isHttpUrl(details.url)) return;
    const frameHost = getExactHostname(details.url);
    if (frameHost === "") return;
    const framePort = getPort(details.url);
    const state = StoreUser.store.getState();
    // Frame hosts only need a marker for their storage. The `cookies`
    // removal that cookies-only cleaning runs on the Chrome build (#655)
    // clears a whole registrable domain, so the page's own marker
    // (getAllCookieActions) already covers its same-site frames.
    if (!hasSiteDataCleanupEnabled(state)) return;
    const debug = getSetting(state, SettingID.DEBUG_MODE) as boolean;

    // Firefox reports the store, the private flag and the frame's
    // ancestors with every request; Chrome needs the tab for those. For a
    // main frame, tab.url still holds the page being left, so the frame's
    // own url is the top-level page.
    let storeId = details.cookieStoreId;
    let incognito: boolean | undefined = details.incognito;
    let topUrl = isMainFrame
      ? details.url
      : details.frameAncestors?.[details.frameAncestors.length - 1]?.url;
    if (incognito === undefined || topUrl === undefined) {
      try {
        const tab = await browser.tabs.get(details.tabId);
        incognito = tab.incognito;
        storeId = storeId ?? tab.cookieStoreId;
        topUrl = topUrl ?? tab.url;
      } catch {
        // The tab closed before its frame finished loading.
        return;
      }
    }
    if (incognito === true) return;
    // Set for a cross-site frame: the page whose partition its marker
    // goes in, and that partition's key.
    let embedderUrl: string | undefined;
    let topLevelSite: string | undefined;
    if (!isMainFrame) {
      // Frames of extension pages, the PDF viewer or a new-tab page are
      // never protected as an open site, so their storage stays alone.
      if (!topUrl || !isHttpUrl(topUrl)) return;
      const topHost = getExactHostname(topUrl);
      // The page's own host gets its marker from the page itself.
      if (topHost === frameHost) return;
      if (extractMainDomain(frameHost) !== extractMainDomain(topHost)) {
        if (!browserCapabilities.storageRemovalIgnoresPartitions) return;
        topLevelSite = topLevelSiteOf(topUrl);
        if (topLevelSite === "") return;
        // cookies.set rejects a partitionKey next to the firstPartyDomain
        // that First-Party Isolation requires.
        if (await isFirstPartyIsolationOn()) return;
        embedderUrl = topUrl;
      }
    }

    await TabEvents.ensureSiteDataMarker(
      {
        firstPartyDomain: extractMainDomain(frameHost),
        host: frameHost,
        port: framePort,
        storeId,
        topLevelSite,
        url: details.url,
      },
      async () => {
        const lookup = withAnyFirstPartyDomain({
          domain: frameHost,
          name: ADCPCOOKIENAME,
          storeId,
        });
        // The key Firefox stores is not always the one it was handed
        // (topLevelSiteOf), so a partitioned marker is looked up across
        // all partitions and matched by site.
        const found =
          (await browser.cookies.getAll(
            embedderUrl === undefined ? lookup : withAllPartitions(lookup)
          )) ?? [];
        return found.some((c) =>
          isMarkerCookieFor(c, frameHost, embedderUrl, framePort)
        );
      },
      debug
    );
  };

  /**
   * Sets the hidden ADCP marker cookie on one exact host and port unless
   * it already has one. Cleanup puts the site data of every host that owns
   * a cookie in its scope, so the marker is what gets a host's storage
   * cleaned when the site keeps its own cookies elsewhere (or sets none).
   * The random path keeps the browser from ever sending it to the site, and
   * isSafeToClean weighs keep rules and open tabs for it like for any
   * cookie. A non-default port goes in the marker's value
   * (markerCookieValue), since storage on that port is only cleared when
   * the removal names it (#574).
   *
   * Requests for the same store, partition, host and port share one write:
   * a lookup that runs while another is still setting the marker would miss
   * it and set a second one (every marker has its own path). Never throws:
   * a failed lookup or write only means this host's storage is not
   * cleaned.
   */
  protected static async ensureSiteDataMarker(
    target: {
      /** The page or frame url the cookie is set for. */
      url: string;
      /** The url's exact host, as getExactHostname returns it. */
      host: string;
      /**
       * The url's non-default port (getPort), or "". Recorded in the
       * marker's value (markerCookieValue) so cleanup can name the port.
       */
      port: string;
      /** Raw cookie store id; undefined means the browser's default. */
      storeId: string | undefined;
      /** The first-party domain to set under First-Party Isolation. */
      firstPartyDomain: string;
      /**
       * For a cross-site frame's host: the partitionKey.topLevelSite of
       * the page that embeds it (topLevelSiteOf). Omitted, the marker is
       * unpartitioned.
       */
      topLevelSite?: string;
    },
    hasMarker: () => Promise<boolean>,
    debug: boolean
  ): Promise<void> {
    const key = `${target.storeId ?? ""}|${target.topLevelSite ?? ""}|${target.host}|${target.port}`;
    if (TabEvents.markersInFlight.has(key)) return;
    TabEvents.markersInFlight.add(key);
    try {
      if (await hasMarker()) return;
      const cookiesAttributes: {
        expirationDate: number;
        name: string;
        path: string;
        storeId: string | undefined;
        value: string;
        firstPartyDomain?: string;
        partitionKey?: { topLevelSite: string };
      } = {
        expirationDate: Math.floor(Date.now() / 1000 + 31557600),
        name: ADCPCOOKIENAME,
        path: `/${uid()}`,
        storeId: target.storeId,
        value: markerCookieValue(target.port),
      };
      // Under FPI, cookies.set without firstPartyDomain rejects; with FPI
      // off, a non-empty firstPartyDomain rejects — hence the probe. The
      // marker still surfaces to cleanup either way, because enumeration
      // passes firstPartyDomain: null (match any).
      if (await isFirstPartyIsolationOn()) {
        cookiesAttributes.firstPartyDomain = target.firstPartyDomain;
      }
      if (target.topLevelSite !== undefined) {
        cookiesAttributes.partitionKey = { topLevelSite: target.topLevelSite };
      }
      await browser.cookies.set({ ...cookiesAttributes, url: target.url });
      adcpLog(
        {
          msg: "TabEvents.ensureSiteDataMarker:  A marker cookie has been set so a later cleanup also clears this host's site data.",
          x: { host: target.host, cadLSCookie: cookiesAttributes },
        },
        debug
      );
    } catch (e: unknown) {
      adcpLog(
        {
          msg: "TabEvents.ensureSiteDataMarker:  Could not set the marker cookie; this host's site data will not be cleaned.",
          type: "warn",
          x: { host: target.host, error: e instanceof Error ? e.message : e },
        },
        debug
      );
    } finally {
      TabEvents.markersInFlight.delete(key);
    }
  }

  /**
   * Rehydrate the tab->domain cache from storage.session on service worker
   * start. Without this, clean-on-domain-change silently stops working after
   * the worker's first idle suspension (~30s), because the in-memory map
   * resets to empty. storage.session clears on browser exit, which matches
   * the lifetime the map had in the MV2 persistent background page.
   */
  public static hydrateFromSession = async (): Promise<void> => {
    if (!browser.storage.session) return;
    const data = await browser.storage.session.get({ tabToDomain: {} });
    TabEvents.tabToDomain =
      (data.tabToDomain as { [key: number]: string }) || {};
  };

  /**
   * Write-through persistence for the in-memory tabToDomain cache. The
   * writes are coalesced: one write of the whole map per
   * SESSION_WRITE_DELAY_MS, not one per tab change, which matters when
   * many tabs load at once (see ./session-write.ts). The missing-
   * storage.session and test-mock guard moved there with the write.
   */
  protected static persistTabToDomain(): void {
    TabEvents.tabToDomainWrite.schedule();
  }

  /** Writes a pending tabToDomain copy now (runtime.onSuspend). */
  public static flushSessionWrite(): Promise<void> {
    return TabEvents.tabToDomainWrite.flush();
  }

  // The coalesced storage.session copy of tabToDomain, read when it is
  // written, so it always carries the latest map.
  protected static tabToDomainWrite = new CoalescedSessionWrite(
    "tabToDomain",
    () => TabEvents.tabToDomain
  );

  // Add a delay to prevent multiple spawns of the browsingDataCleanup cookie
  // In-memory is fine in MV3: it guards a 750ms window armed right after an
  // event, and resetting to empty on a worker restart is the safe default.
  // PER TAB (tabId -> latest tab snapshot): the old single boolean made the
  // first completing tab swallow every OTHER tab that completed inside its
  // 750ms window — their marker cookie and badge actions simply never ran
  // (caught by the E2E FPI marker test, #321).
  protected static pendingTabUpdates: Map<number, browser.tabs.Tab> = new Map();

  protected static tabToDomain: { [key: number]: string } = {};

  // Store-and-host keys of marker writes in progress (ensureSiteDataMarker).
  // In-memory is fine: it only spans one lookup-and-set.
  protected static markersInFlight: Set<string> = new Set();
}
