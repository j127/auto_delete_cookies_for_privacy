/**
 * Part of Auto-Delete Cookies for Privacy, a fork of Cookie AutoDelete.
 * Copyright (c) 2026 j127. Licensed under MIT (see LICENSE).
 */

/**
 * A keep rule's options row on the Saved sites page stays open while its
 * options change (#697). Every update used to give the rule a new id, and
 * the table remembers open rows by id, so ticking one option closed the
 * row. The settings page kept open as the probe moves to the Saved sites
 * tab, opens the rule's row and toggles two options through the real
 * checkboxes; the row stays open and both changes reach the background.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dispatch, storeState, waitFor } from "../helpers/chrome_cdp";
import { SITE } from "../helpers/chromium_fixture";
import { ChromiumRun, startChromiumRun } from "../helpers/chromium_scenario";

let run: ChromiumRun | undefined;

const savedRule = async (): Promise<Expression | undefined> =>
  ((await storeState<State>(run!.session)).lists.default ?? []).find(
    (e) => e.expression === SITE
  );

/** The rule row's expander says whether its options row is open. */
const rowExpanded = (): Promise<boolean> =>
  run!.session.probeEval<boolean>(`(() => {
    const title = chrome.i18n.getMessage("toggleOptionsText");
    const button = [...document.querySelectorAll("button")].find(
      (b) => b.title === title
    );
    return button?.getAttribute("aria-expanded") === "true";
  })()`);

const clickById = (id: string): Promise<boolean> =>
  run!.session.probeEval<boolean>(`(() => {
    const el = document.getElementById(${JSON.stringify(id)});
    el?.click();
    return Boolean(el);
  })()`);

beforeAll(async () => {
  run = await startChromiumRun();
  await dispatch(run.session, {
    type: "ADD_EXPRESSION",
    payload: { expression: SITE, listType: "WHITE", storeId: "default" },
  });
  const added = await waitFor(
    async () => (await savedRule()) !== undefined,
    10000
  );
  if (!added) throw new Error("the keep rule was never added");
  await run.session.probeEval(
    `(location.hash = "tabExpressionList", location.reload(), true)`
  );
  const shown = await waitFor(
    () =>
      run!.session.probeEval<boolean>(
        `[...document.querySelectorAll(".expressionTable td")].some((td) => td.textContent?.includes(${JSON.stringify(SITE)}))`
      ),
    20000
  );
  if (!shown) throw new Error("the Saved sites page never showed the rule");
}, 180000);

afterAll(async () => {
  await run?.stop();
});

describe("Chromium: a keep rule's options row (#697)", () => {
  it("stays open while two of its options are toggled", async () => {
    const rule = await savedRule();
    expect(rule?.id).toBeTruthy();
    const opened = await run!.session.probeEval<boolean>(`(() => {
      const title = chrome.i18n.getMessage("toggleOptionsText");
      const button = [...document.querySelectorAll("button")].find(
        (b) => b.title === title
      );
      button?.click();
      return Boolean(button);
    })()`);
    expect(opened, "the row expander exists").toBe(true);
    expect(await waitFor(rowExpanded, 5000)).toBe(true);

    expect(await clickById(`${rule!.id}-cleanCache`)).toBe(true);
    const cacheSaved = await waitFor(
      async () =>
        (await savedRule())?.cleanSiteData?.some((t) => String(t) === "Cache"),
      10000
    );
    expect(cacheSaved, "the first change reached the background").toBe(true);
    expect(await rowExpanded(), "open after the first toggle").toBe(true);

    expect(await clickById(`${rule!.id}-keepThirdPartyCookies`)).toBe(true);
    const thirdPartySaved = await waitFor(
      async () => (await savedRule())?.firstPartyOnly === true,
      10000
    );
    expect(thirdPartySaved, "the second change reached the background").toBe(
      true
    );
    expect(await rowExpanded(), "open after the second toggle").toBe(true);

    const after = await savedRule();
    expect(after?.id).toBe(rule!.id);
    expect(after?.cleanSiteData).toContain("Cache");
  }, 60000);
});
