/**
 * Part of Auto-Delete Cookies for Privacy, a fork of Cookie AutoDelete.
 * Copyright (c) 2026 j127. Licensed under MIT (see LICENSE).
 */

/**
 * A rule's "Keep third-party cookies stored under this site" option (#692)
 * on Chrome's partitioned cookies (CHIPS).
 *
 * Two sites are kept: adcp.test, with the option unticked (firstPartyOnly),
 * and kept.test, with it ticked. The probe sets four cookies on hosts no
 * tab opens:
 * - a kept.test cookie partitioned under adcp.test: both sites are kept,
 *   but adcp.test's rule does not keep third-party cookies, so it goes;
 * - an adcp.test cookie partitioned under adcp.test itself (first-party
 *   partitioned, like a CDN's challenge cookie): it stays;
 * - an adcp.test cookie partitioned under kept.test, whose rule keeps
 *   third-party cookies: it stays;
 * - an unpartitioned kept.test cookie: it belongs to kept.test everywhere,
 *   so its own rule keeps it.
 * A site without a rule then opens and closes to start a cleanup.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ChromeSession,
  dispatch,
  storeState,
  waitFor,
} from "../helpers/chrome_cdp";
import { OTHER_SITE_HOSTS, SITE } from "../helpers/chromium_fixture";
import {
  ChromiumRun,
  closeTabsAndAwaitCleanup,
  openReadyTabs,
  startChromiumRun,
} from "../helpers/chromium_scenario";

/** A second kept site; no page of the fixture serves it. */
const KEPT_SITE = "kept.test";

interface SetCookie {
  name: string;
  url: string;
  topLevelSite?: string;
}

const DROPPED: SetCookie = {
  name: "adcp_tp_dropped",
  url: `https://player.${KEPT_SITE}/`,
  topLevelSite: `https://${SITE}`,
};
const FIRST_PARTY: SetCookie = {
  name: "adcp_tp_first_party",
  url: `https://cdn.${SITE}/`,
  topLevelSite: `https://${SITE}`,
};
const CONTROL: SetCookie = {
  name: "adcp_tp_control",
  url: `https://player.${SITE}/`,
  topLevelSite: `https://${KEPT_SITE}`,
};
const UNPARTITIONED: SetCookie = {
  name: "adcp_tp_unpartitioned",
  url: `https://player.${KEPT_SITE}/`,
};
const SET_COOKIES = [DROPPED, FIRST_PARTY, CONTROL, UNPARTITIONED];

interface ListedCookie {
  name: string;
  domain: string;
  partition: string | null;
}

/** The probe's cookies, partitioned ones included. */
const probeCookies = (session: ChromeSession): Promise<ListedCookie[]> =>
  session.probeEval<ListedCookie[]>(
    `chrome.cookies.getAll({ partitionKey: {} }).then((cs) => cs
      .filter((c) => c.name.startsWith("adcp_tp_"))
      .map((c) => ({ name: c.name, domain: c.domain,
        partition: c.partitionKey?.topLevelSite ?? null })))`
  );

const names = (cookies: ListedCookie[]): string[] =>
  cookies.map((c) => c.name).sort();

let run: ChromiumRun | undefined;
let before: ListedCookie[] = [];
let after: ListedCookie[] = [];
let cleanupLogged = false;
let droppedReason: { reason?: string; expression?: string } | undefined;
let lastLogEntry = "";

beforeAll(async () => {
  run = await startChromiumRun();
  const { session } = run;
  await dispatch(session, {
    type: "ADD_EXPRESSION",
    payload: {
      expression: `*.${SITE}`,
      firstPartyOnly: true,
      listType: "WHITE",
      storeId: "default",
    },
  });
  await dispatch(session, {
    type: "ADD_EXPRESSION",
    payload: {
      expression: `*.${KEPT_SITE}`,
      listType: "WHITE",
      storeId: "default",
    },
  });
  const added = await waitFor(async () => {
    const state = await storeState<{
      lists: Record<string, { expression: string; firstPartyOnly?: boolean }[]>;
    }>(session);
    const rules = state.lists.default ?? [];
    return (
      rules.some((r) => r.expression === `*.${SITE}` && r.firstPartyOnly) &&
      rules.some((r) => r.expression === `*.${KEPT_SITE}`)
    );
  }, 10000);
  if (!added) throw new Error("the keep rules were not added");

  for (const { name, url, topLevelSite } of SET_COOKIES) {
    const set = await session.probeEval<boolean>(
      `chrome.cookies.set(${JSON.stringify({
        url,
        name,
        value: "v",
        secure: true,
        sameSite: "no_restriction",
        expirationDate: Math.floor(Date.now() / 1000) + 86400,
        ...(topLevelSite && { partitionKey: { topLevelSite } }),
      })}).then((c) => Boolean(c))`
    );
    if (!set) throw new Error(`could not set ${name}`);
  }
  before = await probeCookies(session);

  const tabs = await openReadyTabs(session, [
    `http://${OTHER_SITE_HOSTS.page}/site`,
  ]);
  cleanupLogged = await closeTabsAndAwaitCleanup(session, tabs);
  after = await probeCookies(session);
  const state = await storeState<{
    activityLog?: {
      storeIds: Record<
        string,
        {
          cookie: { name: string };
          reason: string;
          expression?: { expression: string };
        }[]
      >;
    }[];
  }>(session);
  const entry = state.activityLog?.[0];
  lastLogEntry = JSON.stringify(entry ?? null);
  const dropped = Object.values(entry?.storeIds ?? {})
    .flat()
    .find((r) => r.cookie.name === DROPPED.name);
  droppedReason = dropped && {
    reason: dropped.reason,
    expression: dropped.expression?.expression,
  };
}, 180000);

afterAll(async () => {
  await run?.stop();
});

describe("Chromium: a kept site that does not keep third-party cookies (#692)", () => {
  it("stores the four cookies, three of them partitioned", () => {
    expect(names(before)).toEqual(SET_COOKIES.map((c) => c.name).sort());
    const partitionOf = (name: string) =>
      before.find((c) => c.name === name)?.partition;
    expect(partitionOf(DROPPED.name)).toContain(SITE);
    expect(partitionOf(FIRST_PARTY.name)).toContain(SITE);
    expect(partitionOf(CONTROL.name)).toContain(KEPT_SITE);
    expect(partitionOf(UNPARTITIONED.name)).toBeNull();
  });

  it("cleans the other site's cookie stored under the site", () => {
    expect(cleanupLogged).toBe(true);
    expect(names(after), lastLogEntry).not.toContain(DROPPED.name);
  });

  it("logs why: the cookie's own rule keeps it, the site's does not keep third-party cookies", () => {
    expect(droppedReason, lastLogEntry).toEqual({
      reason: "reasonCleanThirdPartyNotKept",
      expression: `*.${KEPT_SITE}`,
    });
  });

  it("keeps the site's own partitioned cookie, the cookie under the other kept site, and the unpartitioned one", () => {
    expect(names(after), lastLogEntry).toEqual(
      [FIRST_PARTY.name, CONTROL.name, UNPARTITIONED.name].sort()
    );
  });
});
