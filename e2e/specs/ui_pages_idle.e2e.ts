/**
 * Part of Auto-Delete Cookies for Privacy, a fork of Cookie AutoDelete.
 * Copyright (c) 2026 j127. Licensed under MIT (see LICENSE).
 */

/**
 * Matrix row 16, the idle variant, with the settings page open (#667).
 * Firefox stops an idle event page after its idle timeout (30 seconds by
 * default) even while a settings page holds its store-bridge port. The
 * page used to reconnect 250 ms after the port closed, which started a new
 * background at once, so an open settings page restarted it every 30
 * seconds. The page now reconnects only when a background start announces
 * itself, on its own next dispatch, or when it is shown again.
 *
 * This file shortens the idle timeout to a few seconds, so Firefox's own
 * idle stop happens several times within a case. Every check reads the
 * background state from chrome context, which wakes nothing, and the
 * settings page stays the selected tab throughout: a site tab is opened in
 * the background from that page, so nothing makes it hidden and shown
 * again (which would reconnect it too).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { By } from "selenium-webdriver";
import {
  FirefoxSession,
  inChrome,
  inProbe,
  launchFirefox,
  probe,
  stopGeckodriver,
  waitUntil,
} from "../helpers/firefox_driver";
import { FixtureServer, startFixtureServer } from "../helpers/fixture_server";
import { FIREFOX_ADDON_ID } from "../../scripts/firefox_manifest";

/** Firefox's event page idle timeout for this file. */
const IDLE_MS = 4000;

let session: FirefoxSession;
let fixture: FixtureServer;

interface ProbeCookie {
  name: string;
}

/** The background's state, read without waking it. */
const backgroundState = async (): Promise<string> =>
  (await inChrome(
    session,
    `return WebExtensionPolicy.getByID(args[0]).extension.backgroundState;`,
    FIREFOX_ADDON_ID
  )) as string;

/**
 * Reads the background state every 200 ms for ms and returns the states
 * seen, in order, each once per run of it. A run of the background lasts
 * at least the idle timeout, so no start goes unseen.
 */
const watchBackground = async (ms: number): Promise<string[]> => {
  const seen: string[] = [];
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const state = await backgroundState();
    if (seen[seen.length - 1] !== state) seen.push(state);
    await new Promise((done) => setTimeout(done, 200));
  }
  return seen;
};

const waitForIdleStop = async (): Promise<void> => {
  const stopped = await waitUntil(
    async () => (await backgroundState()) === "stopped",
    IDLE_MS * 6,
    200
  );
  expect(stopped, "Firefox stopped the idle background").toBe(true);
};

/**
 * The total cookie counter as the settings page shows it (Welcome), read
 * from the page's DOM: no message to the background.
 */
const shownTotal = async (): Promise<number> =>
  Number(
    await inProbe(
      session,
      `return document.getElementById("statTotal")?.textContent ?? "NaN";`
    )
  );

const hasFixtureCookies = async (): Promise<boolean> => {
  const names = (
    (await probe(session, {
      kind: "getAllCookies",
      details: {
        firstPartyDomain: null,
        partitionKey: {},
        domain: "localhost",
      },
    })) as ProbeCookie[]
  ).map((c) => c.name);
  return names.includes("e2e_header") && names.includes("e2e_js");
};

beforeAll(async () => {
  fixture = await startFixtureServer();
  session = await launchFirefox({
    "extensions.background.idle.timeout": IDLE_MS,
  });
  const applied = (await probe(session, {
    kind: "updateSettings",
    settings: { activeMode: true, delayBeforeClean: 1 },
  })) as Record<string, unknown>;
  if (applied.activeMode !== true || applied.delayBeforeClean !== 1) {
    throw new Error(`settings not applied: ${JSON.stringify(applied)}`);
  }
  // The settings page shows the Welcome tab with the counters.
  const shown = await waitUntil(
    async () => Number.isFinite(await shownTotal()),
    15000
  );
  if (!shown) throw new Error("the settings page shows no counter");
}, 120000);

afterAll(async () => {
  await session?.quit();
  stopGeckodriver();
  await fixture?.stop();
});

describe("row 16: the idle stop with the settings page open (#667)", () => {
  it("lets the background stay stopped while the settings page is open", async () => {
    await waitForIdleStop();
    // Long enough for several restarts at the old 250 ms reconnect.
    const seen = await watchBackground(IDLE_MS * 4);
    expect(seen).toEqual(["stopped"]);
  }, 120000);

  it("shows a change the background makes while the page holds no port", async () => {
    await waitForIdleStop();
    const before = await shownTotal();

    // A site tab in the background, opened and closed from the settings
    // page itself: no store-bridge message, and the page stays selected.
    // Its events wake the background, which announces its start, and the
    // cleanup after the tab closes changes the counter.
    const tabId = (await inProbe(
      session,
      `const tab = await browser.tabs.create({ url: args[0], active: false });
       return tab.id;`,
      `${fixture.primary}/cookies`
    )) as number;
    try {
      expect(await waitUntil(hasFixtureCookies, 15000)).toBe(true);
    } finally {
      await inProbe(
        session,
        `await browser.tabs.remove(args[0]); return true;`,
        tabId
      );
    }

    let shown = before;
    const updated = await waitUntil(async () => {
      shown = await shownTotal();
      return shown > before;
    }, 30000);
    if (!updated) {
      console.log(
        "ui_pages_idle diagnostics:",
        JSON.stringify({
          before,
          shown,
          background: await backgroundState(),
          diag: await probe(session, { kind: "diagnostics" }),
        })
      );
    }
    expect(updated, "the open settings page shows the new count").toBe(true);
  }, 120000);

  it("shows the page's own change after the background stopped", async () => {
    await waitForIdleStop();
    expect(await shownTotal()).toBeGreaterThan(0);
    // The page dispatches over a closed port: the dispatch wakes the
    // background and opens a new port, which brings the change back.
    const { driver } = session;
    await driver.switchTo().window(session.probeHandle);
    const resetTitle = (await inProbe(
      session,
      `return browser.i18n.getMessage("resetCookieCounterText");`
    )) as string;
    const resetButton = await driver.findElement(
      By.css(`button[title=${JSON.stringify(resetTitle)}]`)
    );
    await resetButton.click();
    expect(
      await waitUntil(async () => (await shownTotal()) === 0, 15000),
      "the reset counter shows 0"
    ).toBe(true);
  }, 120000);

  it("lets the background stop and stay stopped again after it ran", async () => {
    await waitForIdleStop();
    const seen = await watchBackground(IDLE_MS * 3);
    expect(seen).toEqual(["stopped"]);
  }, 120000);
});
