/**
 * Part of Auto-Delete Cookies for Privacy, a fork of Cookie AutoDelete.
 * Copyright (c) 2026 j127. Licensed under MIT (see LICENSE).
 */
import { browserCapabilities, hasWindowsApi } from "./browser-capabilities";

/**
 * Which tabs.onUpdated events the background acts on (#643).
 *
 * Firefox reports a change to any tab property: title, favicon, audio,
 * attention, reader mode and more. Each one on a loaded tab used to make
 * the extension recount that tab's cookies and repaint its toolbar state,
 * so a page that changes its title once a second (an unread count, a
 * timer) cost a recount every second, in background tabs too. With 250
 * such tabs open that added about half a CPU core on Firefox 161.
 *
 * The handlers only need a page that finished loading (status), a
 * navigation (url) and a tab that was unloaded (discarded):
 * TabEvents.onDomainChange and onTabUpdate act on status "complete",
 * onTabDiscarded on discarded, the open-tabs record on url, and
 * PrivateWindowEvents.onTabSeen (Android) only has to see each private tab
 * once, which tabs.onCreated and the tab's first load already give it.
 */
export const TAB_UPDATE_PROPERTIES = ["status", "url", "discarded"] as const;

/** Whether a tabs.onUpdated change is one the background acts on. */
export const isHandledTabChange = (
  changeInfo: browser.tabs.TabChangeInfo
): boolean =>
  TAB_UPDATE_PROPERTIES.some((name) => changeInfo[name] !== undefined);

type TabUpdatedListener = (
  tabId: number,
  changeInfo: browser.tabs.TabChangeInfo,
  tab: browser.tabs.Tab
) => unknown;

/**
 * Registers a tabs.onUpdated listener that only hears the changes above.
 * Firefox drops the others before they reach the extension, so they don't
 * wake the background at all. Chrome takes no filter, so there the
 * listener returns early instead.
 *
 * Firefox for Android runs the same Firefox build but takes no filter
 * either: its tabs schema declares no extra parameters for onUpdated and
 * its implementation never reads one (bug 1713819), so the filter is only
 * passed where the windows API shows Firefox desktop, and Android also
 * relies on the early return. Registration runs at the top level of the
 * background script, where a throw would stop every listener registered
 * after it, so a browser that rejects the filter still gets the listener
 * without it.
 */
export const addTabUpdatedListener = (listener: TabUpdatedListener): void => {
  const handled: TabUpdatedListener = (tabId, changeInfo, tab) =>
    isHandledTabChange(changeInfo)
      ? listener(tabId, changeInfo, tab)
      : undefined;
  if (browserCapabilities.supportsTabUpdateFilter && hasWindowsApi()) {
    try {
      browser.tabs.onUpdated.addListener(handled, {
        properties: [...TAB_UPDATE_PROPERTIES],
      });
      return;
    } catch (error) {
      // The filter was rejected; the early return above still filters.
      // eslint-disable-next-line no-console
      console.warn(
        "tabs.onUpdated filter rejected, registering without",
        error
      );
    }
  }
  browser.tabs.onUpdated.addListener(handled);
};
