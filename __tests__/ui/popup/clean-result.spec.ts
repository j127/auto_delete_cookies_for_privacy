/**
 * Part of Auto-Delete Cookies for Privacy, a fork of Cookie AutoDelete.
 * Copyright (c) 2026 j127. Licensed under MIT (see LICENSE).
 */
import { readdirSync, readFileSync } from "fs";
import { CLEAN_NOW } from "@/redux/store-bridge";
import {
  cleanResultText,
  countPhrase,
  offersSiteDelete,
  requestCleanup,
  type CleanResult,
} from "@/ui/popup/clean-result";

type Messages = {
  [key: string]: {
    message: string;
    placeholders?: { [name: string]: { content: string } };
  };
};

const localesRoot = new URL("../../../extension/_locales/", import.meta.url);
const readLocale = (locale: string): Messages =>
  JSON.parse(
    readFileSync(new URL(`${locale}/messages.json`, localesRoot), "utf8")
  );
const locales = readdirSync(localesRoot, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();

/** browser.i18n.getMessage over one real messages file. */
const mockLocale = (locale: string) => {
  const messages = readLocale(locale);
  global.browser.i18n.getMessage.mockImplementation(
    (key: string, subs?: string | string[]) => {
      const entry = messages[key];
      if (!entry) return "";
      const args = subs === undefined ? [] : [subs].flat();
      return entry.message.replace(/\$([a-zA-Z0-9_]+)\$/g, (_, name) => {
        const content = Object.entries(entry.placeholders ?? {}).find(
          ([n]) => n.toLowerCase() === name.toLowerCase()
        )?.[1].content;
        return content ? (args[Number(content.slice(1)) - 1] ?? "") : "";
      });
    }
  );
};

const summary = (
  cookies: number,
  sites: number,
  siteSkipped: boolean
): CleanupSummary => ({ cookies, sites, siteSkipped });

describe("the popup's result line (#700)", () => {
  describe("cleanResultText() in English", () => {
    beforeEach(() => mockLocale("en"));

    it.each<[string, CleanResult, string]>([
      [
        "current site skipped, others deleted",
        { kind: "cleanNow", summary: summary(12, 3, true) },
        "Deleted 12 cookies from 3 sites. adcp.test was skipped because it's open in this tab.",
      ],
      [
        "current site skipped, nothing deleted",
        { kind: "cleanNow", summary: summary(0, 0, true) },
        "Nothing deleted. adcp.test was skipped because it's open in this tab.",
      ],
      [
        "current site kept, others deleted",
        { kind: "cleanNow", summary: summary(12, 3, false) },
        "Deleted 12 cookies from 3 sites.",
      ],
      [
        "current site kept, nothing deleted",
        { kind: "cleanNow", summary: summary(0, 0, false) },
        "Nothing to delete. Sites you keep and sites open in tabs are skipped.",
      ],
      [
        "including open tabs, something deleted",
        { kind: "cleanIncludingOpenTabs", summary: summary(12, 3, false) },
        "Deleted 12 cookies from 3 sites.",
      ],
      [
        "including open tabs, nothing deleted",
        { kind: "cleanIncludingOpenTabs", summary: summary(0, 0, false) },
        "Nothing to delete. Only sites you keep are left.",
      ],
      [
        "after the line's delete button",
        { kind: "siteDeleted", cookies: 4 },
        "Deleted 4 cookies from adcp.test.",
      ],
    ])("%s", (_, result, text) => {
      expect(cleanResultText(result, "adcp.test")).toBe(text);
    });

    it("uses the singular for one cookie and one site", () => {
      expect(
        cleanResultText(
          { kind: "cleanNow", summary: summary(1, 1, false) },
          "adcp.test"
        )
      ).toBe("Deleted 1 cookie from 1 site.");
      expect(
        cleanResultText({ kind: "siteDeleted", cookies: 1 }, "adcp.test")
      ).toBe("Deleted 1 cookie from adcp.test.");
    });

    it("counts a site whose stored data alone went as something deleted", () => {
      expect(
        cleanResultText(
          { kind: "cleanNow", summary: summary(0, 1, false) },
          "adcp.test"
        )
      ).toBe("Deleted 0 cookies from 1 site.");
    });
  });

  describe("countPhrase()", () => {
    it("picks Russian's one, few and many forms", () => {
      mockLocale("ru");
      expect(countPhrase("cleanResultCookieCount", 1)).toBe(
        "Удалён 1 файл куки"
      );
      expect(countPhrase("cleanResultCookieCount", 3)).toBe(
        "Удалено 3 файла куки"
      );
      expect(countPhrase("cleanResultCookieCount", 5)).toBe(
        "Удалено 5 файлов куки"
      );
      expect(countPhrase("cleanResultCookieCount", 21)).toBe(
        "Удалён 21 файл куки"
      );
    });

    it("follows the messages file's language, not the browser's", () => {
      // An unsupported browser language falls back to the English file,
      // whose forms must be chosen by English rules.
      mockLocale("en");
      expect(countPhrase("cleanResultSiteCount", 21)).toBe("21 sites");
    });

    it("falls back to the other form, then to the bare number", () => {
      global.browser.i18n.getMessage.mockImplementation((key: string) =>
        key === "pluralFormsLocale" ? "en" : "other:# things"
      );
      expect(countPhrase("anything", 1)).toBe("1 things");
      global.browser.i18n.getMessage.mockImplementation((key: string) =>
        key === "pluralFormsLocale" ? "not a locale!" : "garbage"
      );
      expect(countPhrase("anything", 7)).toBe("7");
    });
  });

  describe.each(locales)("the %s plural forms", (locale) => {
    const messages = readLocale(locale);
    const tag = messages.pluralFormsLocale?.message;

    it("name a language Intl knows", () => {
      expect(tag).toBeTruthy();
      expect(Intl.PluralRules.supportedLocalesOf([tag])).toEqual([tag]);
    });

    it.each(["cleanResultCookieCount", "cleanResultSiteCount"])(
      "of %s cover every category the language has",
      (key) => {
        const forms = messages[key].message.split("|").map((part) => {
          const colon = part.indexOf(":");
          return [part.slice(0, colon), part.slice(colon + 1)];
        });
        const categories = forms.map(([category]) => category);
        expect(categories).toContain("other");
        expect(new Set(categories).size).toBe(categories.length);
        expect(categories.sort()).toEqual(
          [
            ...new Intl.PluralRules(tag).resolvedOptions().pluralCategories,
          ].sort()
        );
        for (const [, text] of forms) {
          expect(text.trim()).not.toBe("");
        }
        // Every form that can stand for more than one number shows it.
        for (const [category, text] of forms) {
          if (
            category === "other" ||
            category === "few" ||
            category === "many"
          ) {
            expect(text).toContain("#");
          }
        }
      }
    );

    it("build every line without a leftover token", () => {
      mockLocale(locale);
      const results: CleanResult[] = [
        { kind: "cleanNow", summary: summary(12, 3, true) },
        { kind: "cleanNow", summary: summary(0, 0, true) },
        { kind: "cleanNow", summary: summary(1, 1, false) },
        { kind: "cleanNow", summary: summary(0, 0, false) },
        { kind: "cleanIncludingOpenTabs", summary: summary(2, 2, false) },
        { kind: "cleanIncludingOpenTabs", summary: summary(0, 0, false) },
        { kind: "siteDeleted", cookies: 5 },
      ];
      for (const result of results) {
        const text = cleanResultText(result, "adcp.test");
        expect(text).not.toMatch(/[$#|]/);
        expect(text.length).toBeGreaterThan(5);
        const namesHost =
          (result.kind === "cleanNow" && result.summary.siteSkipped) ||
          result.kind === "siteDeleted";
        if (namesHost) expect(text).toContain("adcp.test");
      }
    });
  });

  describe("offersSiteDelete()", () => {
    it("offers the button only after Clean now skipped the current site", () => {
      expect(
        offersSiteDelete({ kind: "cleanNow", summary: summary(0, 0, true) })
      ).toBe(true);
      expect(
        offersSiteDelete({ kind: "cleanNow", summary: summary(3, 1, false) })
      ).toBe(false);
      expect(
        offersSiteDelete({
          kind: "cleanIncludingOpenTabs",
          summary: summary(0, 0, true),
        })
      ).toBe(false);
      expect(offersSiteDelete({ kind: "siteDeleted", cookies: 4 })).toBe(false);
    });
  });

  describe("requestCleanup()", () => {
    it("sends the clean request and returns the background's summary", async () => {
      global.browser.runtime.sendMessage.mockResolvedValue(
        summary(2, 1, false)
      );
      const site = { mainDomain: "adcp.test", storeId: "firefox-default" };
      await expect(requestCleanup(false, site)).resolves.toEqual(
        summary(2, 1, false)
      );
      expect(global.browser.runtime.sendMessage).toHaveBeenCalledWith({
        options: { greyCleanup: false, ignoreOpenTabs: false, site },
        type: CLEAN_NOW,
      });
    });

    it("returns null for a missing or malformed answer", async () => {
      global.browser.runtime.sendMessage.mockResolvedValue(undefined);
      await expect(requestCleanup(true)).resolves.toBeNull();
      global.browser.runtime.sendMessage.mockResolvedValue({ cookies: "2" });
      await expect(requestCleanup(true)).resolves.toBeNull();
      global.browser.runtime.sendMessage.mockRejectedValue(new Error("gone"));
      await expect(requestCleanup(true)).resolves.toBeNull();
    });
  });
});
