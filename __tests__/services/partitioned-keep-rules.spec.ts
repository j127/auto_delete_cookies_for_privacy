/**
 * Part of Auto-Delete Cookies for Privacy, a fork of Cookie AutoDelete.
 * Copyright (c) 2026 j127. Licensed under MIT (see LICENSE).
 */

/**
 * Issue #511: keep rules match a cookie's own host (#490), so a rule for
 * youtube.com also kept the cookies of a YouTube player embedded on
 * lenovo.com, which are only ever used there. A cookie partitioned under
 * another site is now kept only while that site is kept too; a cookie
 * partitioned under its own site needs nothing more.
 */
import { initialState } from "@/redux/state";
import {
  cleanSiteData,
  filterSiteData,
  isPartitionKept,
  isSafeToClean,
  matchKeepRules,
  prepareCookie,
} from "@/services/cleanup-service";
import { ADCPCOOKIENAME } from "@/services/libs";
import {
  ListType,
  OpenTabStatus,
  ReasonClean,
  ReasonKeep,
  SiteDataType,
} from "@/typings/enums";
import { when } from "jest-when";

const rule = (expression: string, listType = ListType.WHITE): Expression => ({
  expression,
  id: expression,
  listType,
  storeId: "default",
});

const withRules = (...rules: Expression[]): State => ({
  ...initialState,
  lists: { default: rules },
});

const cookie = (
  overrides: Partial<browser.cookies.Cookie> & { domain: string }
): CookiePropertiesCleanup =>
  prepareCookie({
    hostOnly: false,
    httpOnly: false,
    name: "sid",
    path: "/",
    sameSite: "no_restriction",
    secure: true,
    session: false,
    storeId: "0",
    value: "v",
    ...overrides,
  });

/** A YouTube cookie of a player embedded on lenovo.com. */
const embeddedYouTube = cookie({
  domain: ".youtube.com",
  name: "VISITOR_INFO1_LIVE",
  partitionKey: { topLevelSite: "https://lenovo.com" },
});
const ownYouTube = cookie({ domain: ".youtube.com", name: "SID" });
/** A first-party partitioned cookie, like Cloudflare's (#505). */
const cfClearance = cookie({
  domain: ".beyondunreal.com",
  name: "cf_clearance",
  partitionKey: { topLevelSite: "https://beyondunreal.com" },
});

const youtube = rule("*.youtube.com");
const lenovo = rule("*.lenovo.com");

const judge = (
  state: State,
  props: CookiePropertiesCleanup,
  { greyCleanup = false, openTabs = [] as string[] } = {}
) =>
  isSafeToClean(state, props, {
    greyCleanup,
    ignoreOpenTabs: false,
    openTabDomains: { "0": openTabs },
  });

describe("matchKeepRules()", () => {
  it("matches an unpartitioned cookie by its own host", () => {
    expect(matchKeepRules(withRules(youtube), ownYouTube, false)).toEqual({
      matched: youtube,
      ownMatch: youtube,
    });
  });

  it("drops the own match of a cookie partitioned under a site no rule keeps", () => {
    expect(matchKeepRules(withRules(youtube), embeddedYouTube, false)).toEqual({
      matched: undefined,
      ownMatch: youtube,
      partition: "notKept",
    });
  });

  it("keeps the own match while the embedding site is kept too", () => {
    expect(
      matchKeepRules(withRules(youtube, lenovo), embeddedYouTube, false)
    ).toEqual({ matched: youtube, ownMatch: youtube });
  });

  it("lets a Greylist rule for the embedding site keep it until a startup cleanup", () => {
    const state = withRules(youtube, rule("*.lenovo.com", ListType.GREY));
    expect(matchKeepRules(state, embeddedYouTube, false).matched).toBe(youtube);
    expect(matchKeepRules(state, embeddedYouTube, true).matched).toBe(
      undefined
    );
  });

  it("needs nothing more for a cookie partitioned under its own site", () => {
    const beyondunreal = rule("*.beyondunreal.com");
    expect(matchKeepRules(withRules(beyondunreal), cfClearance, false)).toEqual(
      { matched: beyondunreal, ownMatch: beyondunreal }
    );
  });

  it("does not let the embedding site's rule keep a cookie its own host has no rule for", () => {
    expect(matchKeepRules(withRules(lenovo), embeddedYouTube, false)).toEqual({
      matched: undefined,
      ownMatch: undefined,
    });
  });
});

describe("isSafeToClean() with partitioned cookies (#511)", () => {
  it("cleans an embedded cookie whose own site is kept but whose embedding site is not", () => {
    const result = judge(withRules(youtube), embeddedYouTube);
    expect(result.cleanCookie).toBe(true);
    expect(result.reason).toBe(ReasonClean.PartitionNotKept);
    // The log names the rule that kept the site's own cookies.
    expect(result.expression).toBe(youtube);
  });

  it("still keeps it while the embedding site is open", () => {
    const result = judge(withRules(youtube), embeddedYouTube, {
      openTabs: ["lenovo.com"],
    });
    expect(result.cleanCookie).toBe(false);
    expect(result.reason).toBe(ReasonKeep.OpenTabs);
  });

  it("keeps it when the embedding site is kept as well", () => {
    const result = judge(withRules(youtube, lenovo), embeddedYouTube);
    expect(result.cleanCookie).toBe(false);
    expect(result.reason).toBe(ReasonKeep.MatchedExpression);
  });

  it("keeps the site's own cookies and its first-party partitioned ones", () => {
    expect(judge(withRules(youtube), ownYouTube).reason).toBe(
      ReasonKeep.MatchedExpression
    );
    expect(
      judge(withRules(rule("*.beyondunreal.com")), cfClearance).reason
    ).toBe(ReasonKeep.MatchedExpression);
  });

  it("cleans the embedded cookie at a startup cleanup when the embedding site is only greylisted", () => {
    const state = withRules(youtube, rule("*.lenovo.com", ListType.GREY));
    expect(judge(state, embeddedYouTube).cleanCookie).toBe(false);
    const atStartup = judge(state, embeddedYouTube, { greyCleanup: true });
    expect(atStartup.cleanCookie).toBe(true);
    expect(atStartup.reason).toBe(ReasonClean.PartitionNotKept);
  });

  it("cleans the frame host's partitioned marker the same way (#504)", () => {
    const marker = cookie({
      domain: "www.youtube.com",
      hostOnly: true,
      name: ADCPCOOKIENAME,
      partitionKey: { topLevelSite: "https://lenovo.com" },
      path: "/marker",
      secure: false,
    });
    const result = judge(withRules(youtube), marker);
    expect(result.cleanCookie).toBe(true);
    expect(result.reason).toBe(ReasonClean.PartitionNotKept);
  });
});

describe("site data of a partitioned cookie no rule keeps (#511)", () => {
  const cleaned = (props: CookiePropertiesCleanup): CleanReasonObject => ({
    cached: false,
    cleanCookie: true,
    cookie: props,
    expression: youtube,
    openTabStatus: OpenTabStatus.TabsWasNotIgnored,
    reason: ReasonClean.PartitionNotKept,
  });

  beforeEach(() => {
    when(global.browser.browsingData.remove)
      .calledWith(expect.any(Object), expect.any(Object))
      .mockResolvedValue(undefined as never);
  });

  it("puts its host in the site-data scope like a cookie no rule matches", () => {
    expect(
      filterSiteData(cleaned(embeddedYouTube), SiteDataType.LOCALSTORAGE)
    ).toBe(true);
  });

  it("still leaves the storage of a kept host alone", async () => {
    expect(
      await cleanSiteData(
        withRules(youtube),
        SiteDataType.LOCALSTORAGE,
        [cleaned(embeddedYouTube)],
        false
      )
    ).toEqual([]);
    expect(global.browser.browsingData.remove).not.toHaveBeenCalled();
  });

  it("clears it when the host's rule asks for that storage to be cleaned", async () => {
    const youtubeCleanStorage = {
      ...youtube,
      cleanSiteData: [SiteDataType.LOCALSTORAGE],
    };
    expect(
      await cleanSiteData(
        withRules(youtubeCleanStorage),
        SiteDataType.LOCALSTORAGE,
        [cleaned(embeddedYouTube)],
        false
      )
    ).toEqual([".youtube.com"]);
  });
});

describe("isPartitionKept()", () => {
  it("is true for an unpartitioned cookie and one partitioned under its own site", () => {
    expect(isPartitionKept(withRules(), ownYouTube, false)).toBe(true);
    expect(isPartitionKept(withRules(), cfClearance, false)).toBe(true);
  });

  it("is false under a site no rule keeps, true once a rule keeps it", () => {
    expect(isPartitionKept(withRules(youtube), embeddedYouTube, false)).toBe(
      false
    );
    expect(
      isPartitionKept(withRules(youtube, lenovo), embeddedYouTube, false)
    ).toBe(true);
  });

  it("needs a Whitelist rule for the embedding site at a startup cleanup", () => {
    const grey = withRules(youtube, rule("*.lenovo.com", ListType.GREY));
    expect(isPartitionKept(grey, embeddedYouTube, false)).toBe(true);
    expect(isPartitionKept(grey, embeddedYouTube, true)).toBe(false);
  });
});

/**
 * Issue #692: the rule of the site a cookie is partitioned under can turn
 * off "Keep third-party cookies stored under this site" (firstPartyOnly).
 * Then a cookie of another site partitioned under it goes even while a
 * rule keeps that other site. First-party partitioned cookies and
 * unpartitioned ones are untouched, and an absent field keeps them as
 * before.
 */
describe("the embedding site's firstPartyOnly option (#692)", () => {
  const lenovoFirstPartyOnly: Expression = {
    ...lenovo,
    firstPartyOnly: true,
  };
  const keptBoth = withRules(youtube, lenovoFirstPartyOnly);

  describe("matchKeepRules()", () => {
    it("drops the own match of a third-party cookie under a site that turns the option off", () => {
      expect(matchKeepRules(keptBoth, embeddedYouTube, false)).toEqual({
        matched: undefined,
        ownMatch: youtube,
        partition: "thirdPartyNotKept",
      });
    });

    it("keeps it as before while the option is unset or explicitly on", () => {
      expect(
        matchKeepRules(withRules(youtube, lenovo), embeddedYouTube, false)
      ).toEqual({ matched: youtube, ownMatch: youtube });
      const lenovoKeepsThirdParty = { ...lenovo, firstPartyOnly: false };
      expect(
        matchKeepRules(
          withRules(youtube, lenovoKeepsThirdParty),
          embeddedYouTube,
          false
        )
      ).toEqual({ matched: youtube, ownMatch: youtube });
    });

    it("still keeps the site's first-party partitioned cookies", () => {
      const beyondunreal: Expression = {
        ...rule("*.beyondunreal.com"),
        firstPartyOnly: true,
      };
      expect(
        matchKeepRules(withRules(beyondunreal), cfClearance, false)
      ).toEqual({ matched: beyondunreal, ownMatch: beyondunreal });
    });

    it("leaves unpartitioned cookies alone, on either side", () => {
      // The embedded site's own session, while the embedder drops
      // third-party cookies.
      expect(matchKeepRules(keptBoth, ownYouTube, false).matched).toBe(youtube);
      // The option on a cookie's OWN site's rule says nothing about it.
      const youtubeFirstPartyOnly = { ...youtube, firstPartyOnly: true };
      expect(
        matchKeepRules(withRules(youtubeFirstPartyOnly), ownYouTube, false)
          .matched
      ).toBe(youtubeFirstPartyOnly);
    });

    it("looks only at the embedding site's rule, not the cookie's own", () => {
      const youtubeFirstPartyOnly = { ...youtube, firstPartyOnly: true };
      expect(
        matchKeepRules(
          withRules(youtubeFirstPartyOnly, lenovo),
          embeddedYouTube,
          false
        ).matched
      ).toBe(youtubeFirstPartyOnly);
    });

    it("keeps nothing for a cookie its own host has no rule for, as before", () => {
      expect(
        matchKeepRules(withRules(lenovoFirstPartyOnly), embeddedYouTube, false)
      ).toEqual({ matched: undefined, ownMatch: undefined });
    });
  });

  describe("at a startup cleanup", () => {
    it("drops it under a Whitelist rule that turns the option off", () => {
      expect(matchKeepRules(keptBoth, embeddedYouTube, true)).toEqual({
        matched: undefined,
        ownMatch: youtube,
        partition: "thirdPartyNotKept",
      });
    });

    it("reports a Greylist embedder as not kept at all, whatever its option says", () => {
      const greyFirstPartyOnly: Expression = {
        ...rule("*.lenovo.com", ListType.GREY),
        firstPartyOnly: true,
      };
      const state = withRules(youtube, greyFirstPartyOnly);
      // Before the restart the Greylist rule keeps lenovo.com, and its
      // option drops the third-party cookie.
      expect(matchKeepRules(state, embeddedYouTube, false).partition).toBe(
        "thirdPartyNotKept"
      );
      // At the restart it keeps nothing, so the #511 reason applies.
      expect(matchKeepRules(state, embeddedYouTube, true).partition).toBe(
        "notKept"
      );
    });

    it("keeps it under a Whitelist embedder with the option on, as before", () => {
      expect(
        matchKeepRules(withRules(youtube, lenovo), embeddedYouTube, true)
          .matched
      ).toBe(youtube);
    });
  });

  describe("partition keys of both browsers", () => {
    it.each([
      [
        "Firefox (Total Cookie Protection)",
        { topLevelSite: "https://lenovo.com" },
      ],
      [
        "Chrome (CHIPS)",
        { hasCrossSiteAncestor: true, topLevelSite: "https://lenovo.com" },
      ],
      // Firefox ESR 140 writes a non-default port into the key (#432).
      ["Firefox ESR with a port", { topLevelSite: "http://lenovo.com:8080" }],
    ])("reads the embedding site from a %s key", (_label, partitionKey) => {
      const embedded = cookie({
        domain: ".youtube.com",
        name: "VISITOR_INFO1_LIVE",
        partitionKey: partitionKey as browser.cookies.Cookie["partitionKey"],
      });
      expect(isPartitionKept(keptBoth, embedded, false)).toBe(false);
      expect(isPartitionKept(withRules(youtube, lenovo), embedded, false)).toBe(
        true
      );
    });
  });

  describe("isPartitionKept()", () => {
    it("is false under a site whose rule turns the option off", () => {
      expect(isPartitionKept(keptBoth, embeddedYouTube, false)).toBe(false);
      expect(isPartitionKept(keptBoth, embeddedYouTube, true)).toBe(false);
    });

    it("stays true for first-party partitioned and unpartitioned cookies", () => {
      const beyondunreal: Expression = {
        ...rule("*.beyondunreal.com"),
        firstPartyOnly: true,
      };
      expect(isPartitionKept(withRules(beyondunreal), cfClearance, false)).toBe(
        true
      );
      expect(isPartitionKept(keptBoth, ownYouTube, false)).toBe(true);
    });
  });

  describe("isSafeToClean()", () => {
    it("cleans the third-party cookie with its own reason, naming the cookie's own rule", () => {
      const result = judge(keptBoth, embeddedYouTube);
      expect(result.cleanCookie).toBe(true);
      expect(result.reason).toBe(ReasonClean.ThirdPartyNotKept);
      expect(result.expression).toBe(youtube);
    });

    it("cleans it at a startup cleanup too", () => {
      const result = judge(keptBoth, embeddedYouTube, { greyCleanup: true });
      expect(result.cleanCookie).toBe(true);
      expect(result.reason).toBe(ReasonClean.ThirdPartyNotKept);
    });

    it("still keeps it while the embedding site is open", () => {
      const result = judge(keptBoth, embeddedYouTube, {
        openTabs: ["lenovo.com"],
      });
      expect(result.cleanCookie).toBe(false);
      expect(result.reason).toBe(ReasonKeep.OpenTabs);
    });

    it("keeps the embedding site's own and first-party partitioned cookies", () => {
      const lenovoSession = cookie({ domain: ".lenovo.com", name: "session" });
      const lenovoChips = cookie({
        domain: ".lenovo.com",
        name: "cf_clearance",
        partitionKey: { topLevelSite: "https://lenovo.com" },
      });
      expect(judge(keptBoth, lenovoSession).reason).toBe(
        ReasonKeep.MatchedExpression
      );
      expect(judge(keptBoth, lenovoChips).reason).toBe(
        ReasonKeep.MatchedExpression
      );
    });

    it("keeps the embedded site's own cookies", () => {
      expect(judge(keptBoth, ownYouTube).reason).toBe(
        ReasonKeep.MatchedExpression
      );
    });

    it("still uses the #511 reason when the embedding site is not kept", () => {
      const youtubeFirstPartyOnly = { ...youtube, firstPartyOnly: true };
      expect(
        judge(withRules(youtubeFirstPartyOnly), embeddedYouTube).reason
      ).toBe(ReasonClean.PartitionNotKept);
    });
  });

  describe("site data", () => {
    const cleaned = (props: CookiePropertiesCleanup): CleanReasonObject => ({
      cached: false,
      cleanCookie: true,
      cookie: props,
      expression: youtube,
      openTabStatus: OpenTabStatus.TabsWasNotIgnored,
      reason: ReasonClean.ThirdPartyNotKept,
    });

    it("puts its host in the site-data scope like the #511 case", () => {
      expect(
        filterSiteData(cleaned(embeddedYouTube), SiteDataType.LOCALSTORAGE)
      ).toBe(true);
    });

    it("still leaves the storage of the kept host alone", async () => {
      when(global.browser.browsingData.remove)
        .calledWith(expect.any(Object), expect.any(Object))
        .mockResolvedValue(undefined as never);
      expect(
        await cleanSiteData(
          keptBoth,
          SiteDataType.LOCALSTORAGE,
          [cleaned(embeddedYouTube)],
          false
        )
      ).toEqual([]);
      expect(global.browser.browsingData.remove).not.toHaveBeenCalled();
    });
  });
});
