/**
 * Part of Auto-Delete Cookies for Privacy, a fork of Cookie AutoDelete.
 * Copyright (c) 2026 j127. Licensed under MIT (see LICENSE).
 */
import { CLEAN_NOW } from "@/redux/store-bridge";

/**
 * The popup's result line (#700). Clean now skips the site open in the
 * current tab, and the popup used to say nothing about it, so a click that
 * deleted nothing on the site in front of the user read as broken (an AMO
 * review of 1.5.0). The line says what was deleted and, when the current
 * site was skipped, why, next to the button that deletes it anyway.
 */
export type CleanResult =
  | { kind: "cleanNow"; summary: CleanupSummary }
  | { kind: "cleanIncludingOpenTabs"; summary: CleanupSummary }
  | { kind: "siteDeleted"; cookies: number };

const isSummary = (value: unknown): value is CleanupSummary =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as CleanupSummary).cookies === "number" &&
  typeof (value as CleanupSummary).sites === "number" &&
  typeof (value as CleanupSummary).siteSkipped === "boolean";

/**
 * Asks the background to clean and waits for what it deleted. Resolves
 * with null when there is no answer (the cleanup threw, or the reply was
 * lost), and the popup then shows no line rather than a wrong one.
 */
export const requestCleanup = async (
  ignoreOpenTabs: boolean,
  site?: CleanupSite
): Promise<CleanupSummary | null> => {
  try {
    const reply: unknown = await browser.runtime.sendMessage({
      type: CLEAN_NOW,
      options: { greyCleanup: false, ignoreOpenTabs, site },
    });
    return isSummary(reply) ? reply : null;
  } catch {
    return null;
  }
};

/**
 * browser.i18n has no plurals, so a count's forms live in one message as
 * `category:form` pairs split by `|`, with `#` for the number, e.g.
 * `one:# cookie|other:# cookies`. The categories are Intl.PluralRules'
 * (zero, one, two, few, many, other) for the language of the messages
 * file in use, which pluralFormsLocale names: the browser's own language
 * may be one the extension has no file for. A missing category falls back
 * to `other`.
 */
export const countPhrase = (key: string, count: number): string => {
  const forms = new Map<string, string>();
  for (const part of browser.i18n.getMessage(key).split("|")) {
    const colon = part.indexOf(":");
    if (colon > 0) {
      forms.set(part.slice(0, colon).trim(), part.slice(colon + 1));
    }
  }
  let category = "other";
  try {
    category = new Intl.PluralRules(
      browser.i18n.getMessage("pluralFormsLocale") || "en"
    ).select(count);
  } catch {
    // An invalid locale tag: the "other" form still reads right.
  }
  const form = forms.get(category) ?? forms.get("other");
  return form === undefined ? String(count) : form.replace("#", String(count));
};

const deletedAnything = (summary: CleanupSummary): boolean =>
  summary.cookies > 0 || summary.sites > 0;

/** The line's text; `host` is the hostname the site card shows. */
export const cleanResultText = (result: CleanResult, host: string): string => {
  if (result.kind === "siteDeleted") {
    return browser.i18n.getMessage("cleanResultSiteDeletedText", [
      countPhrase("cleanResultCookieCount", result.cookies),
      host,
    ]);
  }
  const { summary } = result;
  const counts = [
    countPhrase("cleanResultCookieCount", summary.cookies),
    countPhrase("cleanResultSiteCount", summary.sites),
  ];
  if (result.kind === "cleanIncludingOpenTabs") {
    return deletedAnything(summary)
      ? browser.i18n.getMessage("cleanResultDeletedText", counts)
      : browser.i18n.getMessage("cleanResultNothingLeftText");
  }
  if (summary.siteSkipped) {
    return deletedAnything(summary)
      ? browser.i18n.getMessage("cleanResultDeletedSkippedText", [
          ...counts,
          host,
        ])
      : browser.i18n.getMessage("cleanResultNothingSkippedText", [host]);
  }
  return deletedAnything(summary)
    ? browser.i18n.getMessage("cleanResultDeletedText", counts)
    : browser.i18n.getMessage("cleanResultNothingToDeleteText");
};

/**
 * Whether the line offers "Delete this site's cookies": only after Clean
 * now skipped the current site for its open tab, in the simple popup too.
 */
export const offersSiteDelete = (result: CleanResult): boolean =>
  result.kind === "cleanNow" && result.summary.siteSkipped;
