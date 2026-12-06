/**
 * Part of Auto-Delete Cookies for Privacy, a fork of Cookie AutoDelete.
 * Copyright (c) 2026 j127. Licensed under MIT (see LICENSE).
 */

/**
 * Cookies-only cleaning on the Chrome build (#655). Brave keeps each
 * container's cookies where no extension API can see them, and only a
 * browsingData removal reaches them. So with every site-data type off a
 * visited page's host still gets the marker cookie, and once the marker
 * goes the site gets the `cookies` browsingData removal. Chrome for
 * Testing has no containers; this checks the parts it can show:
 *
 * - the page's host gets its marker with cookies-only cleaning;
 * - the cleanup takes the marker and the site's other cookies, and a
 *   keep rule that keeps one cookie by name (#539) still keeps it;
 * - no storage is removed, since no site-data type is on.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  cookiesFor,
  dispatch,
  ProbeCookie,
  readOriginStorage,
  OriginStorage,
  storeState,
  updateSettings,
  waitFor,
} from "../helpers/chrome_cdp";
import {
  OTHER_SITE,
  OTHER_SITE_HOSTS,
  SITE,
  SITE_COOKIE,
  SITE_HOSTS,
  STORAGE_NAMES,
} from "../helpers/chromium_fixture";
import {
  ChromiumRun,
  closeTabsAndAwaitCleanup,
  openReadyTabs,
  startChromiumRun,
} from "../helpers/chromium_scenario";

const MARKER_COOKIE = "ADCPBrowsingDataCleanup";
const EXTRA_COOKIE = "adcp_extra";

const SITE_DATA_OFF = {
  cacheCleanup: false,
  indexedDBCleanup: false,
  localStorageCleanup: false,
  pluginDataCleanup: false,
  serviceWorkersCleanup: false,
};

let run: ChromiumRun | undefined;
let markersBefore: ProbeCookie[] = [];
let siteAfter: ProbeCookie[] = [];
let otherAfter: ProbeCookie[] = [];
let storageAfter: OriginStorage | undefined;
let cleanupLogged = false;
let lastLogEntry = "";

beforeAll(async () => {
  run = await startChromiumRun();
  const { session } = run;
  const applied = await updateSettings(session, SITE_DATA_OFF);
  if (JSON.stringify(applied) !== JSON.stringify(SITE_DATA_OFF)) {
    throw new Error(`settings not applied: ${JSON.stringify(applied)}`);
  }
  // Keeps SITE_COOKIE by name and nothing else of the site.
  await dispatch(session, {
    type: "ADD_EXPRESSION",
    payload: {
      cleanAllCookies: false,
      cookieNames: [SITE_COOKIE],
      expression: SITE,
      listType: "WHITE",
      storeId: "default",
    },
  });
  const added = await waitFor(async () => {
    const state = await storeState<{
      lists: Record<string, { expression: string }[]>;
    }>(session);
    return (state.lists.default ?? []).some((r) => r.expression === SITE);
  }, 10000);
  if (!added) throw new Error(`keep rule ${SITE} was not added`);

  await session.probeEval(
    `chrome.cookies.set({ url: "http://${SITE_HOSTS.page}/", name: "${EXTRA_COOKIE}", value: "1" }).then(() => true)`
  );
  const tabs = await openReadyTabs(session, [
    `http://${SITE_HOSTS.page}/site`,
    `http://${OTHER_SITE_HOSTS.page}/site`,
  ]);
  // The marker is set from the tab's update, a moment after the load.
  await waitFor(
    async () =>
      (await cookiesFor(session, OTHER_SITE)).some(
        (c) => c.name === MARKER_COOKIE
      ),
    10000,
    250
  );
  markersBefore = [
    ...(await cookiesFor(session, SITE)),
    ...(await cookiesFor(session, OTHER_SITE)),
  ].filter((c) => c.name === MARKER_COOKIE);
  cleanupLogged = await closeTabsAndAwaitCleanup(session, tabs);
  siteAfter = await cookiesFor(session, SITE);
  otherAfter = await cookiesFor(session, OTHER_SITE);
  const state = await storeState<{ activityLog?: unknown[] }>(session);
  lastLogEntry = JSON.stringify(state.activityLog?.[0] ?? null);
  storageAfter = await readOriginStorage(
    session,
    `http://${OTHER_SITE_HOSTS.page}`
  );
}, 180000);

afterAll(async () => {
  await run?.stop();
});

describe("Chromium: cookies-only cleaning (#655)", () => {
  it("gives each visited page's host a marker with every site-data type off", () => {
    expect(markersBefore).toEqual(
      expect.arrayContaining([
        { name: MARKER_COOKIE, domain: SITE_HOSTS.page },
        { name: MARKER_COOKIE, domain: OTHER_SITE_HOSTS.page },
      ])
    );
  });

  it("runs a cleanup and logs it", () => {
    expect(cleanupLogged).toBe(true);
  });

  it("removes every cookie of the unkept site, its marker included", () => {
    expect(otherAfter, lastLogEntry).toEqual([]);
  });

  it("keeps the cookie the keep rule names and removes the rest", () => {
    expect(siteAfter, lastLogEntry).toEqual([
      { name: SITE_COOKIE, domain: `.${SITE}` },
    ]);
  });

  it("leaves the unkept site's storage alone", () => {
    expect(storageAfter, lastLogEntry).toEqual({
      origin: `http://${OTHER_SITE_HOSTS.page}`,
      localStorage: [STORAGE_NAMES.localStorage],
      indexedDB: [STORAGE_NAMES.indexedDB],
      cacheStorage: [STORAGE_NAMES.cacheStorage],
    });
  });
});
