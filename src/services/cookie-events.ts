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
  prepareCookie,
  returnContainersOfOpenTabDomains,
} from "./cleanup-service";
import { adcpLog, extractMainDomain, getHostname, getSetting } from "./libs";
import RecentCleanup from "./recent-cleanup";
import StoreUser from "./store-user";
import TabEvents from "./tab-events";

type CookieChangeInfo = {
  removed: boolean;
  cookie: browser.cookies.Cookie;
  cause: browser.cookies.OnChangedCause;
};

export default class CookieEvents extends StoreUser {
  /**
   * How long cookie changes gather before the active tabs are looked up
   * for them (#643). A page can set dozens of cookies while it loads, and
   * some sites rewrite one many times a second; each change used to cost a
   * tabs.query of its own. The badge recount that follows waits 750 ms per
   * tab anyway (TabEvents.onTabUpdate), so this adds nothing a user sees.
   */
  public static readonly COALESCE_MS = 100;

  /** The latest waiting change for each main domain. */
  private static pendingChanges = new Map<string, CookieChangeInfo>();

  private static flushTimer: ReturnType<typeof setTimeout> | undefined;

  public static async onCookieChanged(
    changeInfo: CookieChangeInfo
  ): Promise<void> {
    // Truncate cookie value (purely for debug)
    changeInfo.cookie.value = "***";
    CookieEvents.pendingChanges.set(
      extractMainDomain(changeInfo.cookie.domain),
      changeInfo
    );
    CookieEvents.flushTimer ??= setTimeout(() => {
      void CookieEvents.flushCookieChanges();
    }, CookieEvents.COALESCE_MS);
  }

  /**
   * Forces a tab update on every active tab whose site had a cookie change
   * since the last flush, with one tabs.query for all of them. Runs
   * COALESCE_MS after the first change of a batch.
   */
  public static async flushCookieChanges(): Promise<void> {
    clearTimeout(CookieEvents.flushTimer);
    CookieEvents.flushTimer = undefined;
    const pending = CookieEvents.pendingChanges;
    if (pending.size === 0) return;
    CookieEvents.pendingChanges = new Map();
    // Get the current active tab(s)
    const tabQuery = await browser.tabs.query({
      active: true,
      windowType: "normal",
    });
    tabQuery.forEach((tab) => {
      // Tabs.id with tabs.TAB_ID_NONE do not host content tabs
      // Tabs.url is always present as we already have the 'tabs' permission.
      if (!tab.id || !tab.url) return;
      const changeInfo = pending.get(extractMainDomain(getHostname(tab.url)));
      if (changeInfo) {
        // Force Tab Update function
        TabEvents.onTabUpdate(tab.id, { cookieChanged: changeInfo }, tab);
      }
    });
  }

  /**
   * Schedules the active-mode cleanup again when a site sets a cookie right
   * after a cleanup emptied it and no tab shows it any more: responses to
   * requests still in flight when its tab closed (see RecentCleanup).
   *
   * The ADCP marker cookie counts like any other. It is only set while a
   * page or same-site frame of its host loads, so with the site still open
   * the open-tab check below stops it, and without one the page that just
   * loaded may have written storage that only another cleanup removes.
   */
  public static async rescheduleCleanupForLateCookie(changeInfo: {
    removed: boolean;
    cookie: browser.cookies.Cookie;
    cause: browser.cookies.OnChangedCause;
  }): Promise<void> {
    const { cause, cookie, removed } = changeInfo;
    // An overwrite reports the replaced cookie as removed, then the new one
    // as added with cause "explicit"; only that second event counts.
    if (removed || cause === "overwrite") return;
    if (!getSetting(StoreUser.store.getState(), SettingID.ACTIVE_MODE)) {
      return;
    }
    await RecentCleanup.settled();
    // The same main domain cleanup checks open tabs by: a partitioned
    // cookie belongs to its partition's top-level site.
    const { mainDomain } = prepareCookie(cookie);
    if (!RecentCleanup.wasRecentlyCleaned(mainDomain)) return;
    const state = StoreUser.store.getState();
    const openTabDomains = await returnContainersOfOpenTabDomains(
      false,
      getSetting(state, SettingID.CLEAN_DISCARDED) as boolean
    );
    if (openTabDomains[cookie.storeId]?.includes(mainDomain)) return;
    adcpLog(
      {
        msg: "CookieEvents.rescheduleCleanupForLateCookie:  A recently cleaned site with no open tab set a cookie.  Scheduling another cleanup.",
        x: { mainDomain, name: cookie.name, storeId: cookie.storeId },
      },
      getSetting(state, SettingID.DEBUG_MODE) as boolean
    );
    await AlarmEvents.createActiveModeAlarm();
  }
}
