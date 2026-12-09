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

import { ListType, SettingID } from "@/typings/enums";
import {
  getHostname,
  returnMatchedExpressionObject,
  tabCookieStoreId,
} from "./libs";

// A tab can close between the event that captured it and these paint calls
// (TabEvents.onTabUpdate delays actions by ~750 ms, and the cookie fetch adds
// more). Chromium then rejects with "No tab with id: N" and Firefox with
// "Invalid tab ID: N" — there is nothing left to paint, so those specific
// rejections are dropped. Anything else is
// re-thrown asynchronously so real failures still surface.
const isMissingTabError = (e: unknown): boolean =>
  /No tab with id|Invalid tab ID/.test(String(e));

const ignoreMissingTab = (result: Promise<unknown> | void): void => {
  Promise.resolve(result).catch((e) => {
    if (!isMissingTabError(e)) throw e;
  });
};

/**
 * The badge text color, the same on every tab. It is set once, without a
 * tabId, by the session's toolbar paint (paintToolbarOncePerSession);
 * every tab's badge falls back to that global value, and a navigation,
 * which clears a tab's own badge values, leaves it alone. It used to be
 * set again on every tab paint, one call per tab for a value that never
 * changes (#668).
 */
export const BADGE_TEXT_COLOR = "white";

// Show the # of cookies in icon. The text color is the global one
// (BADGE_TEXT_COLOR).
export const showNumberOfCookiesInIcon = (
  tab: browser.tabs.Tab,
  cookieLength: number
): void => {
  if (browser.action.setBadgeText) {
    ignoreMissingTab(
      browser.action.setBadgeText({
        tabId: tab.id,
        text: `${cookieLength === 0 ? "" : cookieLength.toString()}`,
      })
    );
  }
};

// Set BrowserAction Title with number of cookies in square brackets.
export const showNumberOfCookiesInTitle = async (
  tab: browser.tabs.Tab,
  otherInfo: {
    cookieLength?: number;
    listType?: string;
  }
): Promise<void> => {
  const mf = browser.runtime.getManifest();
  const tabTitle = `${mf.name} ${mf.version}`;

  // The current title is read only for what the caller does not pass. A
  // tab's own paint after its cookie count (TabEvents.getAllCookieActions)
  // passes both the list and the count, so the new title is known without
  // asking the browser what the tab shows, and the getTitle call is
  // skipped (#668). The paints without a count (the store-change repaint,
  // repaintChangedTabs, and the session's paint of every tab) still read
  // the count back from the title.
  let curData: RegExpExecArray | null = null;
  if (otherInfo.cookieLength === undefined || !otherInfo.listType) {
    let curTitle: string;
    try {
      curTitle = await browser.action.getTitle({
        tabId: tab.id,
      });
    } catch (e) {
      // The tab closed while this paint was queued; skip it entirely.
      if (isMissingTabError(e)) return;
      throw e;
    }
    curData = /\[(.*)] \((\d*)\)/.exec(curTitle);
  }
  const newData = {
    // ?? not ||: a fresh count of 0 is authoritative and must replace a
    // stale non-zero count parsed back out of the current title (#101).
    cookies: otherInfo.cookieLength ?? ((curData && curData[2]) || 0),
    list: otherInfo.listType || (curData && curData[1]) || "NO LIST",
  };

  ignoreMissingTab(
    browser.action.setTitle({
      tabId: tab.id,
      title: `${tabTitle} [${newData.list}] (${newData.cookies})`,
    })
  );
};

// Set Badge Color accordingly (to matching list)
const setBadgeColor = (tab: browser.tabs.Tab, color = "default") => {
  const badgeBackgroundColor: { [key: string]: string } = {
    default: "blue",
    red: "red",
    yellow: "#e6a32e",
  };
  if (browser.action.setBadgeBackgroundColor) {
    ignoreMissingTab(
      browser.action.setBadgeBackgroundColor({
        color: badgeBackgroundColor[color],
        tabId: tab.id,
      })
    );
  }
};

// Set Background icon color and badgeBackgroundColor accordingly.
const setIconColor = (
  tab: browser.tabs.Tab,
  keepDefault = false,
  color = "default"
) => {
  if (browser.action.setIcon) {
    ignoreMissingTab(
      browser.action.setIcon({
        path: {
          48: `/icons/icon_48${
            keepDefault || color === "default" ? "" : `_${color}`
          }.png`,
        },
        tabId: tab.id,
      })
    );
  }

  setBadgeColor(tab, color);
};

// Set background icon for browser.
export const setGlobalIcon = async (enabled: boolean): Promise<void> => {
  // This sets global icon
  if (browser.action.setIcon) {
    // Set Global Icon
    await browser.action.setIcon({
      path: {
        48: `/icons/icon_48${enabled ? "" : "_greyscale"}.png`,
      },
    });

    const tabAwait = await browser.tabs.query({
      windowType: "normal",
    });
    for (const tab of tabAwait) {
      if (tab.id !== browser.tabs.TAB_ID_NONE) {
        // Not awaited: a tab that closed since the query must neither
        // reject this whole function nor stop the remaining tabs from
        // being repainted.
        ignoreMissingTab(
          browser.action.setIcon({
            path: {
              48: `/icons/icon_48${enabled ? "" : "_greyscale"}.png`,
            },
            tabId: tab.id,
          })
        );
      }
    }
  }
};

/**
 * Sets the badge text color for every tab at once (BADGE_TEXT_COLOR): no
 * tabId, so each tab's badge falls back to it.
 */
export const setGlobalBadgeTextColor = async (): Promise<void> => {
  if (browser.action.setBadgeTextColor) {
    await browser.action.setBadgeTextColor({ color: BADGE_TEXT_COLOR });
  }
};

/**
 * The settings a tab's toolbar paint reads (toolbarPaint below). A store
 * change that leaves these and the lists alone repaints no tab (#644), so
 * a setting the paint starts to read must be added here as well; a spec
 * checks that the two agree.
 */
export const TOOLBAR_SETTINGS: ReadonlyArray<SettingID> = [
  SettingID.ACTIVE_MODE,
  SettingID.CONTEXTUAL_IDENTITIES,
  SettingID.KEEP_DEFAULT_ICON,
];

/**
 * What a tab's toolbar shows, worked out from the store alone (#644), so
 * two states can be compared tab by tab without asking the browser what it
 * shows. While automatic cleaning is on the icon takes the color too, and
 * keepDefault is the setting's value only where it changes that icon (a
 * yellow or red tab), so paints that look the same compare equal.
 */
type ToolbarPaint = Readonly<{
  active: boolean;
  color: "default" | "red" | "yellow";
  keepDefault: boolean;
  list: string;
}>;

const toolbarPaint = (
  state: State,
  tab: browser.tabs.Tab,
  cookieLength?: number
): ToolbarPaint => {
  const active = state.settings[SettingID.ACTIVE_MODE].value as boolean;
  const matchedExpression = returnMatchedExpressionObject(
    state,
    // An incognito Chrome tab has no cookieStoreId; its rules live in
    // the Private list (#478).
    tabCookieStoreId(tab),
    getHostname(tab.url || "")
  );

  let color: ToolbarPaint["color"];
  if (matchedExpression) {
    switch (matchedExpression.listType) {
      case ListType.WHITE:
        color = "default";
        break;
      case ListType.GREY:
        color = "yellow";
        break;
      default:
        color = "red";
        break;
    }
  } else {
    // An unlisted tab is red unless it is known to hold no cookies; the
    // store-change repaints pass no count, so they paint it red.
    color =
      cookieLength !== undefined && cookieLength === 0 ? "default" : "red";
  }

  return {
    active,
    color,
    keepDefault:
      active &&
      color !== "default" &&
      Boolean(state.settings[SettingID.KEEP_DEFAULT_ICON].value),
    list: matchedExpression ? matchedExpression.listType : "NO LIST",
  };
};

const samePaint = (a: ToolbarPaint, b: ToolbarPaint): boolean =>
  a.active === b.active &&
  a.color === b.color &&
  a.keepDefault === b.keepDefault &&
  a.list === b.list;

const paintToolbar = (
  tab: browser.tabs.Tab,
  paint: ToolbarPaint,
  cookieLength?: number
): void => {
  showNumberOfCookiesInTitle(tab, { listType: paint.list, cookieLength });
  if (paint.active) {
    setIconColor(tab, paint.keepDefault, paint.color);
  } else {
    setBadgeColor(tab, paint.color);
  }
};

// Check if the site is protected and adjust the icon and titles appropriately
export const checkIfProtected = async (
  state: State,
  tab: browser.tabs.Tab | undefined = undefined,
  cookieLength?: number
): Promise<void> => {
  let activeTabs: browser.tabs.Tab[] = [];

  if (tab) {
    activeTabs.push(tab);
  } else {
    // No tab provided - re-evaluate every normal tab, not just the active
    // ones. Expression and settings changes (popup keeps, context-menu adds,
    // removals) must also repaint background tabs of the same site (#263).
    activeTabs = await browser.tabs.query({
      windowType: "normal",
    });
  }

  activeTabs.forEach((aTab) => {
    paintToolbar(aTab, toolbarPaint(state, aTab, cookieLength), cookieLength);
  });
};

/**
 * storage.session flag: this browser session's toolbar has been painted,
 * global icon and every tab (paintToolbarOncePerSession).
 */
export const TOOLBAR_PAINTED_KEY = "toolbarPainted";

/**
 * The toolbar paint a background start does: the global icon for the
 * automatic-cleaning state and the global badge text color
 * (BADGE_TEXT_COLOR), then every normal tab's icon, title and badge color
 * (setGlobalIcon, setGlobalBadgeTextColor, then checkIfProtected with no
 * tab). It runs once per browser session, which storage.session marks: at
 * a browser start, install, update, enable or reload, each of which
 * empties storage.session. A wake-up after the event page or service
 * worker was stopped for being idle skips it. The browser keeps each tab's
 * icon, title and badge while the background is stopped, and the global
 * values with them (checked on Firefox and Chrome: e2e matrix row 16 and
 * e2e/chromium/toolbar_restart.e2e.ts, which also read the badge text
 * color back), and nothing the paint reads can change while no background
 * runs: the keep lists and settings only change through it, and a tab
 * that loads wakes it and is painted by its own events. Repainting on
 * every wake-up cost four calls per open tab, so a burst of 250 tabs that
 * woke the background made about 1000 extra calls, each leaving garbage
 * behind.
 *
 * Without storage.session (or when reading it fails) it paints on every
 * start, as before. The flag is set only after the paint, so a start that
 * fails midway paints again on the next one. Returns whether it painted.
 */
export const paintToolbarOncePerSession = async (
  state: State
): Promise<boolean> => {
  const session = browser.storage.session;
  if (session) {
    try {
      const flag = await session.get({ [TOOLBAR_PAINTED_KEY]: false });
      if (flag?.[TOOLBAR_PAINTED_KEY] === true) return false;
    } catch {
      // Unreadable: paint, as without storage.session.
    }
  }
  await setGlobalIcon(state.settings[SettingID.ACTIVE_MODE].value as boolean);
  await setGlobalBadgeTextColor();
  await checkIfProtected(state);
  await Promise.resolve(session?.set({ [TOOLBAR_PAINTED_KEY]: true })).catch(
    () => undefined
  );
  return true;
};

/** Whether anything a tab's toolbar paint reads differs between a and b. */
const toolbarInputsChanged = (a: State, b: State): boolean =>
  a.lists !== b.lists ||
  TOOLBAR_SETTINGS.some(
    (id) => a.settings[id]?.value !== b.settings[id]?.value
  );

/**
 * The repaint after a store change (#644). `before` is the state the
 * toolbar was last repainted for. Only the normal tabs whose paint differs
 * between it and `state` are repainted, so a keep-list change still
 * reaches every open tab of that site, background tabs included (#263),
 * and leaves the other tabs alone. A change to neither the lists nor
 * TOOLBAR_SETTINGS (activity log, counters, cache, most settings) skips
 * even the tab query. With no `before`, every tab is repainted.
 */
export const repaintChangedTabs = async (
  before: State | undefined,
  state: State
): Promise<void> => {
  if (before && !toolbarInputsChanged(before, state)) return;
  const tabs = await browser.tabs.query({
    windowType: "normal",
  });
  tabs.forEach((tab) => {
    const paint = toolbarPaint(state, tab);
    if (before && samePaint(toolbarPaint(before, tab), paint)) return;
    paintToolbar(tab, paint);
  });
};
