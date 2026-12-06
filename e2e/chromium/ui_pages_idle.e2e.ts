/**
 * Part of Auto-Delete Cookies for Privacy, a fork of Cookie AutoDelete.
 * Copyright (c) 2026 j127. Licensed under MIT (see LICENSE).
 */

/**
 * The service worker's idle stop with the settings page open (#667).
 * Chrome stops an idle extension service worker after about 30 seconds,
 * which closes the settings page's store-bridge port. The page used to
 * reconnect 250 ms later, which started a new worker at once, so an open
 * settings page kept the worker from ever staying stopped. The page now
 * reconnects only when a worker start announces itself, on its own next
 * dispatch, or when it is shown again.
 *
 * Each case stops the worker over CDP (closing its target, as Chrome's
 * idle stop does) and reads the target list, which attaches to nothing and
 * wakes nothing. The settings page stays where it is: the site tab is
 * opened in the background from that page.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  cookiesFor,
  sleep,
  stopServiceWorker,
  waitFor,
  workerRunning,
} from "../helpers/chrome_cdp";
import { SITE, SITE_HOSTS } from "../helpers/chromium_fixture";
import { ChromiumRun, startChromiumRun } from "../helpers/chromium_scenario";

let run: ChromiumRun | undefined;

/**
 * The total cookie counter as the settings page shows it (Welcome), read
 * from the page's DOM: no message to the worker.
 */
const shownTotal = async (): Promise<number> =>
  Number(
    await run!.session.probeEval<string>(
      `document.getElementById("statTotal")?.textContent ?? "NaN"`
    )
  );

/** Stops the worker unless Chrome already did. */
const ensureStopped = async (): Promise<void> => {
  if (await workerRunning(run!.session)) await stopServiceWorker(run!.session);
};

beforeAll(async () => {
  run = await startChromiumRun();
  // The background writes its store to storage.local a second after a
  // change. Stopping the worker over CDP before that write would start the
  // next one without the run's settings (automatic cleaning on), which
  // Chrome's own idle stop, 30 seconds after the last event, never does.
  const persisted = await waitFor(
    () =>
      run!.session.probeEval<boolean>(
        `chrome.storage.local.get("state").then(({ state }) => {
          const settings = JSON.parse(state ?? "{}").settings ?? {};
          return settings.activeMode?.value === true && settings.delayBeforeClean?.value === 1;
        })`
      ),
    15000
  );
  if (!persisted) throw new Error("the run's settings were never saved");
  const shown = await waitFor(
    async () => Number.isFinite(await shownTotal()),
    15000
  );
  if (!shown) throw new Error("the settings page shows no counter");
}, 180000);

afterAll(async () => {
  await run?.stop();
});

describe("Chromium: the worker's idle stop with the settings page open (#667)", () => {
  it("lets the stopped worker stay stopped while the settings page is open", async () => {
    await ensureStopped();
    // Long enough for many restarts at the old 250 ms reconnect.
    const started = await waitFor(() => workerRunning(run!.session), 10000);
    expect(started, "no worker started").toBeUndefined();
  }, 60000);

  it("shows a change the background makes while the page holds no port", async () => {
    const { session } = run!;
    await ensureStopped();
    const before = await shownTotal();

    // A site tab in the background, opened and closed from the settings
    // page itself: no store-bridge message, and the page stays where it
    // is. Its events wake the worker, which announces its start, and the
    // cleanup after the tab closes changes the counter.
    const tabId = await session.probeEval<number>(
      `chrome.tabs.create({ url: "http://${SITE_HOSTS.page}/site", active: false }).then((t) => t.id)`
    );
    try {
      const set = await waitFor(
        async () => (await cookiesFor(session, SITE)).length > 0,
        15000
      );
      expect(set, "the site set its cookie").toBeTruthy();
    } finally {
      await session.probeEval(`chrome.tabs.remove(${tabId}).then(() => true)`);
    }

    let shown = before;
    const updated = await waitFor(async () => {
      shown = await shownTotal();
      return shown > before;
    }, 30000);
    expect(
      updated,
      `the open settings page shows the new count (${before} -> ${shown})`
    ).toBe(true);
  }, 90000);

  it("shows the page's own change after the worker stopped", async () => {
    const { session } = run!;
    // Let the cleanup above finish before the worker is stopped.
    await sleep(2000);
    await ensureStopped();
    expect(await shownTotal()).toBeGreaterThan(0);
    // The page dispatches over a closed port: the dispatch wakes the
    // worker and opens a new port, which brings the change back.
    const clicked = await session.probeEval<boolean>(`(() => {
      const title = chrome.i18n.getMessage("resetCookieCounterText");
      const button = [...document.querySelectorAll("button")].find(
        (b) => b.title === title
      );
      button?.click();
      return Boolean(button);
    })()`);
    expect(clicked, "the reset button exists").toBe(true);
    const reset = await waitFor(async () => (await shownTotal()) === 0, 15000);
    expect(reset, "the reset counter shows 0").toBe(true);
  }, 60000);
});
