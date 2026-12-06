/**
 * Part of Auto-Delete Cookies for Privacy, a fork of Cookie AutoDelete.
 * Copyright (c) 2026 j127. Licensed under MIT (see LICENSE).
 */

/**
 * A tab's toolbar across a service worker restart. Chrome stops an idle
 * extension service worker after about 30 seconds and starts it again on
 * the next event. The background start paints every open tab only once
 * per browser session (paintToolbarOncePerSession), because Chrome keeps
 * each tab's action title, badge and icon in the browser process while
 * the worker is stopped. This spec checks both halves: values set on a
 * tab are still there after a restart, which therefore leaves them alone,
 * and a start that finds no "painted" mark in storage.session (a new
 * browser session) repaints the tab. Chrome has no getter for a tab's
 * icon; it is kept in the same per-tab action state as the title and
 * badge, and the Firefox row 16 case reads it back.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { restartServiceWorker, sleep, waitFor } from "../helpers/chrome_cdp";
import { SITE_HOSTS } from "../helpers/chromium_fixture";
import {
  ChromiumRun,
  openReadyTabs,
  startChromiumRun,
} from "../helpers/chromium_scenario";

interface Toolbar {
  title: string;
  badgeText: string;
  badgeBackgroundColor: number[];
}

const SENTINEL = {
  title: "restart sentinel",
  badgeText: "R",
  badgeBackgroundColor: [1, 2, 3, 255],
};

let run: ChromiumRun | undefined;
let tabId = 0;

const toolbar = (): Promise<Toolbar> =>
  run!.session.probeEval<Toolbar>(`(async () => ({
    title: await chrome.action.getTitle({ tabId: ${tabId} }),
    badgeText: await chrome.action.getBadgeText({ tabId: ${tabId} }),
    badgeBackgroundColor: await chrome.action.getBadgeBackgroundColor({ tabId: ${tabId} }),
  }))()`);

/**
 * The badge text color as the site tab shows it and as the global value
 * the session's paint sets (#668: no tab gets its own).
 */
const badgeTextColors = (): Promise<{ tab: number[]; global: number[] }> =>
  run!.session.probeEval<{ tab: number[]; global: number[] }>(`(async () => ({
    tab: await chrome.action.getBadgeTextColor({ tabId: ${tabId} }),
    global: await chrome.action.getBadgeTextColor({}),
  }))()`);

const WHITE = [255, 255, 255, 255];
const SENTINEL_TEXT_COLOR = [4, 5, 6, 255];

/** Puts the sentinel on the site tab, from the settings page. */
const setSentinel = (): Promise<unknown> =>
  run!.session.probeEval(`(async () => {
    const tabId = ${tabId};
    await chrome.action.setTitle({ tabId, title: ${JSON.stringify(SENTINEL.title)} });
    await chrome.action.setBadgeText({ tabId, text: ${JSON.stringify(SENTINEL.badgeText)} });
    await chrome.action.setBadgeBackgroundColor({ tabId, color: ${JSON.stringify(SENTINEL.badgeBackgroundColor)} });
    await chrome.action.setIcon({ tabId, path: { 48: "/icons/icon_48_yellow.png" } });
    return true;
  })()`);

/**
 * Restarts the worker and waits until the new one has finished starting:
 * the store bridge answers only after the background's init.
 */
const restartAndSettle = async (): Promise<void> => {
  await restartServiceWorker(run!.session);
  const answered = await waitFor(
    () =>
      run!.session.probeEval<boolean>(
        `chrome.runtime.sendMessage({ type: "@@STORE_UPDATE_STATE" }).then((s) => Boolean(s && s.settings))`
      ),
    20000
  );
  expect(answered, "the restarted worker answers the store bridge").toBe(true);
  // The start's paint calls are not awaited one by one; give them a moment.
  await sleep(1000);
};

const sessionFlag = (): Promise<unknown> =>
  run!.session.probeEval(
    `chrome.storage.session.get("toolbarPainted").then((r) => r.toolbarPainted ?? null)`
  );

beforeAll(async () => {
  run = await startChromiumRun();
  const { session } = run;
  await openReadyTabs(session, [`http://${SITE_HOSTS.page}/site`]);
  tabId = await session.probeEval<number>(
    `chrome.tabs.query({ url: "http://${SITE_HOSTS.page}/*" }).then((t) => t[0].id)`
  );
  const painted = await waitFor(
    async () => (await toolbar()).title.includes("[NO LIST]"),
    30000
  );
  if (!painted) {
    throw new Error(
      `site tab never painted: ${JSON.stringify(await toolbar())}`
    );
  }
  // Let the page's own cookie events and their paints settle.
  await sleep(3000);
}, 180000);

afterAll(async () => {
  await run?.stop();
});

describe("Chromium: a tab's toolbar across a service worker restart", () => {
  it("marks the browser session as painted", async () => {
    expect(await sessionFlag()).toBe(true);
  });

  it("gives the badge a white text color, set once for every tab", async () => {
    expect(await badgeTextColors()).toEqual({ tab: WHITE, global: WHITE });
  });

  it("keeps the tab's title and badge, and does not repaint them", async () => {
    await setSentinel();
    // The session's paint sets the global badge text color only once
    // (#668), so a restart must leave a sentinel there too.
    await run!.session.probeEval(
      `chrome.action.setBadgeTextColor({ color: ${JSON.stringify(SENTINEL_TEXT_COLOR)} }).then(() => true)`
    );
    expect(await toolbar()).toEqual(SENTINEL);
    await restartAndSettle();
    expect(await toolbar()).toEqual(SENTINEL);
    expect(await badgeTextColors()).toEqual({
      tab: SENTINEL_TEXT_COLOR,
      global: SENTINEL_TEXT_COLOR,
    });
  }, 60000);

  it("repaints the tab when storage.session has no painted mark", async () => {
    await run!.session.probeEval(
      `chrome.storage.session.remove("toolbarPainted").then(() => true)`
    );
    await setSentinel();
    await restartAndSettle();
    const after = await toolbar();
    expect(after.title).toMatch(/\[NO LIST\] \(\d+\)$/);
    expect(after.badgeBackgroundColor).not.toEqual(
      SENTINEL.badgeBackgroundColor
    );
    expect(await badgeTextColors()).toEqual({ tab: WHITE, global: WHITE });
    expect(await sessionFlag()).toBe(true);
  }, 60000);
});
