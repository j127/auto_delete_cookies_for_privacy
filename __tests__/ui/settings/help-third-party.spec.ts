/**
 * Part of Auto-Delete Cookies for Privacy, a fork of Cookie AutoDelete.
 * Copyright (c) 2026 j127. Licensed under MIT (see LICENSE).
 */
import { readdirSync, readFileSync } from "fs";

// The Help section on third-party cookies stored under a site (#692) tells
// people which checkbox to untick and warns that older versions ignore it.
// These tests check that every translation quotes its own label for the
// option, so the instructions match the editor, and keeps the warning.

const LOCALES_ROOT = new URL("../../../extension/_locales/", import.meta.url);

type Messages = Record<string, { message: string }>;
const readLocale = (locale: string): Messages =>
  JSON.parse(
    readFileSync(new URL(`${locale}/messages.json`, LOCALES_ROOT), "utf8")
  ) as Messages;
const LOCALES = readdirSync(LOCALES_ROOT, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();

describe("Help: third-party cookies stored under a site", () => {
  it("explains the option and the export caveat in English", () => {
    const messages = readLocale("en");
    const body = messages.helpThirdPartyBody.message;
    expect(messages.keepThirdPartyCookiesText.message).toBe(
      "Keep third-party cookies stored under this site"
    );
    expect(body).toContain("Keep third-party cookies stored under this site");
    expect(body).toContain("Cookie AutoDelete");
    expect(body).toMatch(/older versions/i);
    // Help never names a browser's feature names, only what happens.
    expect(body).not.toContain("Total Cookie Protection");
    expect(body).not.toContain("CHIPS");
  });

  it.each(LOCALES)("%s quotes its own label and keeps the caveat", (locale) => {
    const messages = readLocale(locale);
    const body = messages.helpThirdPartyBody.message;
    expect(body).toContain(messages.keepThirdPartyCookiesText.message);
    expect(body).toContain("Cookie AutoDelete");
    // The grey label is the plain label plus "until restart", so the
    // startup wording reads as the same option.
    expect(messages.keepThirdPartyCookiesGreyText.message).not.toBe(
      messages.keepThirdPartyCookiesText.message
    );
  });

  it.each(LOCALES)("%s keeps the placeholders of the log message", (locale) => {
    const message = readLocale(locale).reasonCleanThirdPartyNotKept.message;
    for (const name of ["$matchedExpression$", "$listType$", "$mainDomain$"])
      expect(message).toContain(name);
  });
});
