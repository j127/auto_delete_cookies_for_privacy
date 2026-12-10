/**
 * Part of Auto-Delete Cookies for Privacy, a fork of Cookie AutoDelete.
 * Copyright (c) 2026 j127. Licensed under MIT (see LICENSE).
 */

/**
 * Matrix row 25, the popup's clean actions (#700), in a real Firefox with
 * a fresh install's settings. An AMO review of 1.5.0 said Clean now and
 * manual delete did not work. They did: Clean now skips the site open in
 * the current tab, and nothing said so. The popup now shows a line under
 * its buttons that says what was deleted and, when the current site was
 * skipped, offers to delete its cookies anyway.
 *
 * The popup is the real popup/popup.html in a frame inside the probe tab
 * while the site's tab is the active one, as in cookie_list.e2e.ts, and
 * the tests click its own buttons. Two port-less .test sites come through
 * Firefox's proxy prefs: www.adcp.test is the current site, and
 * www.adcp-news.test the other site that Clean now deletes.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  FirefoxSession,
  inProbe,
  launchFirefox,
  probe,
  stopGeckodriver,
  waitUntil,
} from "../helpers/firefox_driver";
import {
  FixtureServer,
  SHOP_COOKIE_COUNT,
  proxyPrefs,
  startFixtureServer,
} from "../helpers/fixture_server";

const SITE = "http://www.adcp.test/shop";
const HOST = "www.adcp.test";
/** The name the site card, and so the result line, gives the site. */
const SHOWN = "adcp.test";
const OTHER = "http://www.adcp-news.test/shop";
const OTHER_HOST = "www.adcp-news.test";
/** Firefox for Android shows the popup full-width on phones this narrow. */
const PHONE_WIDTH = 414;

let session: FirefoxSession;
let fixture: FixtureServer;
const openedTabs: number[] = [];

/** The site's cookies in one store, the ADCP marker left out. */
const cookieNames = async (host: string, storeId?: string): Promise<string[]> =>
  (await inProbe(
    session,
    `const all = await browser.cookies.getAll({
       domain: args[0],
       firstPartyDomain: null,
       partitionKey: {},
       ...(args[1] !== null && { storeId: args[1] }),
     });
     return all.map((c) => c.name).filter((n) => !n.startsWith("ADCP"));`,
    host,
    storeId ?? null
  )) as string[];

/** Opens url as a loaded tab and closes it, which leaves its cookies. */
const visit = async (url: string, cookieStoreId?: string): Promise<void> => {
  await inProbe(
    session,
    `const tab = await browser.tabs.create({
       url: args[0],
       active: false,
       ...(args[1] !== null && { cookieStoreId: args[1] }),
     });
     const deadline = Date.now() + 20000;
     for (;;) {
       const t = await browser.tabs.get(tab.id);
       if (t.status === "complete" && t.title === "ready") break;
       if (Date.now() > deadline) throw new Error("site load timed out");
       await new Promise((r) => setTimeout(r, 200));
     }
     await browser.tabs.remove(tab.id);
     return true;`,
    url,
    cookieStoreId ?? null
  );
};

/**
 * Opens url as the active tab, then mounts the popup in a frame of the
 * probe tab: one script, since switching webdriver back to the probe tab
 * in between would make the probe tab active instead.
 */
const mountPopup = async (
  url: string,
  cookieStoreId?: string
): Promise<number> => {
  const tabId = (await inProbe(
    session,
    `const until = async (check, what) => {
       const deadline = Date.now() + 20000;
       while (!(await check())) {
         if (Date.now() > deadline) throw new Error("timed out: " + what);
         await new Promise((r) => setTimeout(r, 200));
       }
     };
     const tab = await browser.tabs.create({
       url: args[0],
       active: true,
       ...(args[1] !== null && { cookieStoreId: args[1] }),
     });
     await until(async () => {
       const t = await browser.tabs.get(tab.id);
       return t.status === "complete" && t.title === "ready";
     }, "site load");
     document.getElementById("e2ePopupFrame")?.remove();
     const frame = document.createElement("iframe");
     frame.id = "e2ePopupFrame";
     frame.style.cssText = "width: 430px; height: 900px; border: 0; display: block;";
     frame.src = "/popup/popup.html";
     document.body.prepend(frame);
     await until(
       () => frame.contentDocument?.getElementById("cadPopup") != null,
       "popup mount"
     );
     return tab.id;`,
    url,
    cookieStoreId ?? null
  )) as number;
  openedTabs.push(tabId);
  return tabId;
};

/** Runs body with `doc` as the popup frame's document. */
const inPopup = (body: string, ...args: unknown[]): Promise<unknown> =>
  inProbe(
    session,
    `const doc = document.getElementById("e2ePopupFrame").contentDocument;
     ${body}`,
    ...args
  );

const click = (selector: string): Promise<unknown> =>
  inPopup(
    `const el = doc.querySelector(args[0]);
     if (!el) throw new Error("no element " + args[0]);
     el.click();
     return true;`,
    selector
  );

/** Clicks the first button whose text is label. */
const clickLabel = (label: string): Promise<unknown> =>
  inPopup(
    `const button = [...doc.querySelectorAll("button")].find(
       (b) => b.textContent === args[0]
     );
     if (!button) throw new Error("no button " + args[0]);
     button.click();
     return true;`,
    label
  );

const lineText = async (): Promise<string> =>
  (await inPopup(
    `return doc.getElementById("cleanResultText")?.textContent ?? "";`
  )) as string;

/** Waits for the result line to read something other than previous. */
const nextLine = async (previous = ""): Promise<string> => {
  let text = "";
  const changed = await waitUntil(async () => {
    text = await lineText();
    return text !== "" && text !== previous;
  }, 20000);
  if (!changed) throw new Error(`the result line stayed "${previous}"`);
  return text;
};

const hasDeleteButton = async (): Promise<boolean> =>
  (await inPopup(
    `return doc.getElementById("cleanResultDeleteSite") !== null;`
  )) as boolean;

/**
 * Whether anything in the popup is wider than a phone: the root's minimum
 * width comes down to the screen's there (popupMinWidth), so the frame
 * plays a 414 px screen.
 */
const overflowsPhone = async (): Promise<string[]> =>
  (await inPopup(
    `const frame = document.getElementById("e2ePopupFrame");
     frame.style.width = args[0] + "px";
     doc.documentElement.style.minWidth = args[0] + "px";
     void doc.documentElement.offsetWidth;
     const wide = [...doc.querySelectorAll("#cadPopup *")]
       .filter((el) => el.getBoundingClientRect().right > args[0] + 0.5)
       .map((el) => el.id || el.tagName);
     if (doc.documentElement.scrollWidth > args[0]) wide.push("document");
     return wide;`,
    PHONE_WIDTH
  )) as string[];

const setKeepRule = (expression: string, storeId = "default") =>
  probe(session, {
    kind: "dispatch",
    action: {
      type: "ADD_EXPRESSION",
      payload: { expression, listType: "WHITE", storeId },
    },
  });

const clearKeepRules = async (): Promise<void> => {
  const state = (await probe(session, { kind: "getState" })) as {
    lists?: Record<string, Expression[]>;
  };
  for (const expressions of Object.values(state.lists ?? {})) {
    for (const expression of expressions) {
      await probe(session, {
        kind: "dispatch",
        action: { type: "REMOVE_EXPRESSION", payload: expression },
      });
    }
  }
};

beforeAll(async () => {
  fixture = await startFixtureServer();
  session = await launchFirefox(proxyPrefs(fixture.port));
}, 180000);

afterEach(async () => {
  while (openedTabs.length > 0) {
    const tabId = openedTabs.pop() as number;
    await inProbe(
      session,
      "try { await browser.tabs.remove(args[0]); } catch {} return true;",
      tabId
    );
  }
  await clearKeepRules();
});

afterAll(async () => {
  await session?.quit();
  stopGeckodriver();
  await fixture?.stop();
});

describe("popup clean actions (#700, row 25)", () => {
  it("says the site card deletes nothing while auto-delete is off, and names this tab in the tooltip", async () => {
    await mountPopup(SITE);
    const card = (await inPopup(
      `return {
         status: doc.getElementById("siteStatus").textContent,
         card: doc.getElementById("siteCard").textContent,
         tooltip: doc.getElementById("cleanButtonContainer").title,
       };`
    )) as { status: string; card: string; tooltip: string };
    expect(card.status).toBe(
      "Auto-delete is off, so leaving this site deletes nothing."
    );
    expect(card.card).not.toContain("will be cleaned");
    expect(card.tooltip).toBe(
      "Deletes cookies from sites you haven't kept. Sites open in a tab, including this one, are skipped."
    );

    await probe(session, {
      kind: "updateSettings",
      settings: { activeMode: true },
    });
    const on = await waitUntil(async () =>
      (
        (await inPopup(
          `return doc.getElementById("siteCard").textContent;`
        )) as string
      ).includes("will be cleaned")
    );
    await probe(session, {
      kind: "updateSettings",
      settings: { activeMode: false },
    });
    expect(on).toBe(true);
  });

  it("says Clean now skipped the open site and deletes it from the line", async () => {
    await visit(OTHER);
    expect(await cookieNames(OTHER_HOST)).toHaveLength(SHOP_COOKIE_COUNT);
    await mountPopup(SITE);
    expect(await cookieNames(HOST)).toHaveLength(SHOP_COOKIE_COUNT);

    await click("#cleanButtonContainer");
    const skipped = await nextLine();
    expect(skipped).toBe(
      `Deleted ${SHOP_COOKIE_COUNT} cookies from 1 site. ${SHOWN} was skipped because it's open in this tab.`
    );
    expect(await cookieNames(OTHER_HOST)).toEqual([]);
    expect(await cookieNames(HOST)).toHaveLength(SHOP_COOKIE_COUNT);
    expect(await hasDeleteButton()).toBe(true);
    expect(await overflowsPhone()).toEqual([]);

    await click("#cleanResultDeleteSite");
    expect(await nextLine(skipped)).toBe(
      `Deleted ${SHOP_COOKIE_COUNT} cookies from ${SHOWN}.`
    );
    expect(await cookieNames(HOST)).toEqual([]);
    expect(await hasDeleteButton()).toBe(false);
  });

  it("says nothing was deleted when the open site was all there was", async () => {
    await mountPopup(SITE);
    await click("#cleanButtonContainer");
    expect(await nextLine()).toBe(
      `Nothing deleted. ${SHOWN} was skipped because it's open in this tab.`
    );
    expect(await hasDeleteButton()).toBe(true);
    expect(await cookieNames(HOST)).toHaveLength(SHOP_COOKIE_COUNT);
  });

  it("names no skipped site when the current site is kept", async () => {
    await setKeepRule("*.adcp.test");
    await visit(OTHER);
    await mountPopup(SITE);
    await click("#cleanButtonContainer");
    const deleted = await nextLine();
    expect(deleted).toBe(`Deleted ${SHOP_COOKIE_COUNT} cookies from 1 site.`);
    expect(await hasDeleteButton()).toBe(false);
    expect(await overflowsPhone()).toEqual([]);

    // Asked again, the line changes to the new answer.
    await click("#cleanButtonContainer");
    expect(await nextLine(deleted)).toBe(
      "Nothing to delete. Sites you keep and sites open in tabs are skipped."
    );
    expect(await cookieNames(HOST)).toHaveLength(SHOP_COOKIE_COUNT);
  });

  it("says what Clean now, including open tabs, deleted", async () => {
    await probe(session, {
      kind: "updateSettings",
      settings: { showAdvancedPopupControls: true },
    });
    try {
      await mountPopup(SITE);
      await clickLabel("Clean now, including open tabs");
      const deleted = await nextLine();
      expect(deleted).toBe(`Deleted ${SHOP_COOKIE_COUNT} cookies from 1 site.`);
      expect(await cookieNames(HOST)).toEqual([]);
      await clickLabel("Clean now, including open tabs");
      expect(await nextLine(deleted)).toBe(
        "Nothing to delete. Only sites you keep are left."
      );
    } finally {
      await probe(session, {
        kind: "updateSettings",
        settings: { showAdvancedPopupControls: false },
      });
    }
  });

  it("finds the skipped site in its container's store", async () => {
    const { cookieStoreId } = (await probe(session, {
      kind: "createContainer",
      name: "Work",
    })) as { cookieStoreId: string };
    try {
      await mountPopup(SITE, cookieStoreId);
      expect(await cookieNames(HOST, cookieStoreId)).toHaveLength(
        SHOP_COOKIE_COUNT
      );
      await click("#cleanButtonContainer");
      const skipped = await nextLine();
      expect(skipped).toBe(
        `Nothing deleted. ${SHOWN} was skipped because it's open in this tab.`
      );
      await click("#cleanResultDeleteSite");
      expect(await nextLine(skipped)).toBe(
        `Deleted ${SHOP_COOKIE_COUNT} cookies from ${SHOWN}.`
      );
      expect(await cookieNames(HOST, cookieStoreId)).toEqual([]);
    } finally {
      await probe(session, { kind: "removeContainer", cookieStoreId });
    }
  });
});
