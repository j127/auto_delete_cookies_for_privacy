/**
 * Copyright (c) 2017-2022 Kenny Do and CAD Team (https://github.com/Cookie-AutoDelete/Cookie-AutoDelete/graphs/contributors)
 * Licensed under MIT (https://github.com/Cookie-AutoDelete/Cookie-AutoDelete/blob/3.X.X-Branch/LICENSE)
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

import {
  ListType,
  OpenTabStatus,
  ReasonClean,
  ReasonKeep,
  SettingID,
  SiteDataType,
} from "@/typings/enums";
import { browserCapabilities, hasContainerApi } from "./browser-capabilities";
import CarriedOpenTabs from "./carried-open-tabs";
import { cookieNamesInclude } from "./cookie-name-patterns";
import {
  ADCPCOOKIENAME,
  adcpLog,
  extractMainDomain,
  getHostname,
  getMatchedExpressions,
  getSetting,
  isAWebpage,
  markerCookiePort,
  prepareCleanupScope,
  prepareCookieDomain,
  removeCookieAtEveryScheme,
  returnMatchedExpressionObject,
  showNotification,
  siteDataToBrowser,
  siteDataToRemovalTypes,
  SITEDATATYPES,
  sleep,
  tabCookieStoreId,
  throwErrorNotification,
  trimDot,
  dedupeCookies,
  effectiveListKey,
  topLevelSiteCandidates,
  undefinedIsTrue,
  withAllPartitions,
  withAnyFirstPartyDomain,
} from "./libs";
import RecentCleanup from "./recent-cleanup";

/** Prepare a cookie for deletion */
export const prepareCookie = (
  cookie: browser.cookies.Cookie,
  debug = false
): CookiePropertiesCleanup => {
  const cookieProperties = {
    ...cookie,
    hostname: "",
    mainDomain: "",
    preparedCookieDomain: prepareCookieDomain(cookie),
  };
  if (cookieProperties.preparedCookieDomain.startsWith("file:")) {
    cookieProperties.hostname = cookieProperties.preparedCookieDomain;
    cookieProperties.mainDomain = cookieProperties.preparedCookieDomain;
  } else if (cookie.partitionKey?.topLevelSite) {
    // Partitioned cookie (TCP/CHIPS): open-tab protection keys on the
    // PARTITION's top-level site — that is the site the user actually
    // visits, so its open tabs are what protect the partition's
    // third-party cookies. Expression lists match the cookie's OWN host,
    // like every other cookie: a rule for a site keeps that site's
    // cookies, not the third-party ones stored under it (#490). The
    // removal URL (preparedCookieDomain) targets the cookie's own domain
    // too.
    cookieProperties.hostname = getHostname(
      cookieProperties.preparedCookieDomain
    );
    cookieProperties.mainDomain = extractMainDomain(
      getHostname(cookie.partitionKey.topLevelSite)
    );
  } else {
    cookieProperties.hostname = getHostname(
      cookieProperties.preparedCookieDomain
    );
    cookieProperties.mainDomain = extractMainDomain(cookieProperties.hostname);
  }
  adcpLog(
    {
      msg: "CleanupService.prepareCookie: results",
      x: {
        domain: cookie.domain,
        path: cookie.path,
        partitionKey: cookie.partitionKey,
        preparedCookieDomain: cookieProperties.preparedCookieDomain,
        mainDomain: cookieProperties.mainDomain,
        hostname: cookieProperties.hostname,
      },
    },
    debug
  );
  return cookieProperties;
};

/**
 * The keep rule that applies to a cookie, and the rule it would have had
 * if only its own host counted. Rules match a cookie's own host (#490).
 * A cookie partitioned under ANOTHER site is only ever used on that site,
 * so its own site's rule keeps it only while that site is kept too
 * (#511): a rule for youtube.com keeps the YouTube session, not the
 * cookies of a YouTube player embedded on lenovo.com. A cookie
 * partitioned under its own site (a first-party CHIPS cookie such as
 * Cloudflare's cf_clearance) needs nothing more. At a startup cleanup a
 * Greylist rule keeps nothing, so the embedding site's rule has to be on
 * the Whitelist then. The embedding site's rule can also turn off "Keep
 * third-party cookies stored under this site" (firstPartyOnly, #692):
 * then no cookie of another site partitioned under it is kept, whatever
 * that site's own rule says. `partition` says which of these dropped the
 * own match, so the cleanup log can tell the two apart.
 */
export const matchKeepRules = (
  state: State,
  cookieProperties: CookiePropertiesCleanup,
  greyCleanup: boolean
): {
  matched?: Expression;
  ownMatch?: Expression;
  partition?: PartitionDrop;
} => {
  const ownMatch = returnMatchedExpressionObject(
    state,
    cookieProperties.storeId,
    cookieProperties.hostname
  );
  if (!ownMatch) return { matched: undefined, ownMatch };
  const partition = partitionDrop(state, cookieProperties, greyCleanup);
  if (partition === undefined) return { matched: ownMatch, ownMatch };
  return { matched: undefined, ownMatch, partition };
};

/**
 * Why the partition a cookie is stored in stops its own site's rule from
 * keeping it, if it does (see matchKeepRules):
 * - "notKept": no rule keeps the site it is partitioned under (#511), or
 *   only a Greylist rule does and this is a startup cleanup;
 * - "thirdPartyNotKept": the rule that keeps that site has "Keep
 *   third-party cookies stored under this site" turned off (#692).
 */
export type PartitionDrop = "notKept" | "thirdPartyNotKept";

/**
 * The partition check behind matchKeepRules and isPartitionKept.
 * Undefined for an unpartitioned cookie and for one partitioned under its
 * own site (the option turns off third-party cookies only), and for a
 * cookie partitioned under a site a rule keeps without turning the option
 * off. At a startup cleanup a Greylist rule for that site keeps nothing,
 * so that case reads "notKept" whatever its option says.
 */
export const partitionDrop = (
  state: State,
  cookieProperties: CookiePropertiesCleanup,
  greyCleanup: boolean
): PartitionDrop | undefined => {
  const { storeId, hostname, mainDomain, partitionKey } = cookieProperties;
  const topLevelSite = partitionKey?.topLevelSite;
  if (!topLevelSite || extractMainDomain(hostname) === mainDomain) {
    return undefined;
  }
  const embedderMatch = returnMatchedExpressionObject(
    state,
    storeId,
    getHostname(topLevelSite)
  );
  if (
    embedderMatch === undefined ||
    (greyCleanup && embedderMatch.listType !== ListType.WHITE)
  ) {
    return "notKept";
  }
  return embedderMatch.firstPartyOnly === true
    ? "thirdPartyNotKept"
    : undefined;
};

/**
 * Whether the partition a cookie is stored in lets its own site's rule keep
 * it (#511): true for an unpartitioned cookie and for one partitioned under
 * its own site, otherwise only while a rule also keeps the site it is
 * partitioned under, and that rule keeps third-party cookies stored under
 * it (#692). See matchKeepRules. The keep-rule editor lists cookie
 * names through this too, so it shows what cleanup can keep.
 */
export const isPartitionKept = (
  state: State,
  cookieProperties: CookiePropertiesCleanup,
  greyCleanup: boolean
): boolean => partitionDrop(state, cookieProperties, greyCleanup) === undefined;

/** Returns an object representing the cookie with internal flags */
export const isSafeToClean = (
  state: State,
  cookieProperties: CookiePropertiesCleanup,
  cleanupProperties: CleanupPropertiesInternal
): CleanReasonObject => {
  const debug = getSetting(state, SettingID.DEBUG_MODE) as boolean;
  const { mainDomain, storeId, hostname, name, expirationDate, session } =
    cookieProperties;
  const partialCookieInfo = {
    mainDomain,
    storeId,
    hostname,
    name,
    expirationDate,
    session,
  };
  const { greyCleanup, openTabDomains, ignoreOpenTabs } = cleanupProperties;
  const openTabStatus = ignoreOpenTabs
    ? OpenTabStatus.TabsWereIgnored
    : OpenTabStatus.TabsWasNotIgnored;
  adcpLog(
    {
      msg: "CleanupService.isSafeToClean:  Properties Debug",
      x: { partialCookieInfo, cleanupProperties, openTabStatus },
    },
    debug
  );

  // Tests if the main domain is open on that specific storeId/container
  if (openTabDomains[storeId] && openTabDomains[storeId].includes(mainDomain)) {
    adcpLog(
      {
        msg: `CleanupService.isSafeToClean:  mainDomain found in openTabsDomain[${storeId}] - not cleaning.`,
        x: { partialCookieInfo, openTabsInStoreId: openTabDomains[storeId] },
      },
      debug
    );
    return {
      cached: false,
      cleanCookie: false,
      cookie: cookieProperties,
      openTabStatus,
      reason: ReasonKeep.OpenTabs,
    };
  }

  // Checks the list for the first available match
  const {
    matched: matchedExpression,
    ownMatch,
    partition,
  } = matchKeepRules(state, cookieProperties, greyCleanup);
  // The cookie's own site is kept, but the site it is partitioned under
  // is not (matchKeepRules): it goes like a cookie no rule matches. The
  // same goes for a cookie partitioned under a kept site whose rule does
  // not keep third-party cookies stored under it (#692).
  if (!matchedExpression && ownMatch) {
    const thirdParty = partition === "thirdPartyNotKept";
    adcpLog(
      {
        msg: thirdParty
          ? "CleanupService.isSafeToClean:  matched Expression, but the cookie is partitioned under a site whose rule does not keep third-party cookies.  Safe to Clean."
          : "CleanupService.isSafeToClean:  matched Expression, but the cookie is partitioned under a site no rule keeps.  Safe to Clean.",
        x: { partialCookieInfo, ownMatch },
      },
      debug
    );
    return {
      cached: false,
      cleanCookie: true,
      cookie: cookieProperties,
      expression: ownMatch,
      openTabStatus,
      reason: thirdParty
        ? ReasonClean.ThirdPartyNotKept
        : ReasonClean.PartitionNotKept,
    };
  }

  // Internal ADCP marker cookie Checks
  if (
    matchedExpression &&
    cookieProperties.name === ADCPCOOKIENAME &&
    (matchedExpression.listType === ListType.WHITE ||
      (matchedExpression.listType === ListType.GREY &&
        (greyCleanup ||
          (matchedExpression.cleanSiteData &&
            matchedExpression.cleanSiteData.length !== 0))))
  ) {
    adcpLog(
      {
        msg: "CleanupService.isSafeToClean:  Internal ADCP marker cookie.  Removing Cookie to trigger browsingData cleanups.",
        x: {
          partialCookieInfo,
          cleanSiteData: matchedExpression.cleanSiteData,
        },
      },
      debug
    );
    return {
      cached: false,
      cleanCookie: true,
      cookie: cookieProperties,
      expression: matchedExpression,
      openTabStatus,
      reason: greyCleanup
        ? ReasonClean.CADSiteDataCookieRestart
        : ReasonClean.CADSiteDataCookie,
    };
  }

  // Check if cookie is expired.
  if (getSetting(state, SettingID.CLEAN_EXPIRED) as boolean) {
    const now = Math.ceil(Date.now() / 1000);
    if (expirationDate && expirationDate < now) {
      adcpLog(
        {
          msg: `CleanupService.isSafeToClean:  Cookie Expired since ${expirationDate}.  Date.now is ${now}`,
          x: {
            partialCookieInfo,
            cleanSiteData: matchedExpression?.cleanSiteData,
          },
        },
        debug
      );
      return {
        cached: false,
        cleanCookie: true,
        cookie: cookieProperties,
        expression: matchedExpression,
        openTabStatus,
        reason: greyCleanup
          ? ReasonClean.ExpiredCookieRestart
          : ReasonClean.ExpiredCookie,
      };
    }
  }

  // Startup cleanup checks
  if (greyCleanup && !matchedExpression) {
    adcpLog(
      {
        msg: "CleanupService.isSafeToClean:  unmatched and greyCleanup.  Safe to Clean",
        x: partialCookieInfo,
      },
      debug
    );
    return {
      cached: false,
      cleanCookie: true,
      cookie: cookieProperties,
      openTabStatus,
      reason: ReasonClean.StartupNoMatchedExpression,
    };
  }

  if (
    greyCleanup &&
    matchedExpression &&
    matchedExpression.listType === ListType.GREY &&
    // Tests the cleanAllCookies flag and if it doesn't include that name or if there is no cookieNames
    (undefinedIsTrue(matchedExpression.cleanAllCookies) ||
      (matchedExpression.cookieNames &&
        !cookieNamesInclude(
          matchedExpression.cookieNames,
          cookieProperties.name
        )))
  ) {
    adcpLog(
      {
        msg: "CleanupService.isSafeToClean:  greyCleanup - matching Expression and cookie name was unchecked.  Safe to Clean.",
        x: { partialCookieInfo, matchedExpression },
      },
      debug
    );
    return {
      cached: false,
      cleanCookie: true,
      cookie: cookieProperties,
      expression: matchedExpression,
      openTabStatus,
      reason: ReasonClean.StartupCleanupAndGreyList,
    };
  }

  // Normal cleanup checks
  if (!matchedExpression) {
    adcpLog(
      {
        msg: "CleanupService.isSafeToClean:  unmatched Expression.  Safe to Clean.",
        x: partialCookieInfo,
      },
      debug
    );
    return {
      cached: false,
      cleanCookie: true,
      cookie: cookieProperties,
      openTabStatus,
      reason: ReasonClean.NoMatchedExpression,
    };
  }
  if (
    matchedExpression &&
    !undefinedIsTrue(matchedExpression.cleanAllCookies) &&
    matchedExpression.cookieNames &&
    !cookieNamesInclude(matchedExpression.cookieNames, cookieProperties.name)
  ) {
    adcpLog(
      {
        msg: "CleanupService.isSafeToClean:  matched Expression but unchecked cookie name.  Safe to Clean.",
        x: { partialCookieInfo, matchedExpression },
      },
      debug
    );
    return {
      cached: false,
      cleanCookie: true,
      cookie: cookieProperties,
      expression: matchedExpression,
      openTabStatus,
      reason: ReasonClean.MatchedExpressionButNoCookieName,
    };
  }
  adcpLog(
    {
      msg: "CleanupService.isSafeToClean:  Matched Expression and cookie name.  Cookie stays!",
      x: { partialCookieInfo, matchedExpression },
    },
    debug
  );
  return {
    cached: false,
    cleanCookie: false,
    cookie: cookieProperties,
    expression: matchedExpression,
    openTabStatus,
    reason: ReasonKeep.MatchedExpression,
  };
};

/**
 * A cookie's identity as the cookies API shows it: store, name, domain,
 * path, partition and first-party domain. Chrome's own key also holds the
 * cookie's source scheme and port under scheme and port binding, which
 * the API does not expose, so two live cookies can share this key.
 */
export const cookieIdentityKey = (cookie: browser.cookies.Cookie): string => {
  const partitionKey = cookie.partitionKey as
    { topLevelSite?: string; hasCrossSiteAncestor?: boolean } | undefined;
  return [
    cookie.storeId,
    cookie.name,
    cookie.domain,
    cookie.path,
    partitionKey?.topLevelSite ?? "",
    partitionKey?.hasCrossSiteAncestor === undefined
      ? ""
      : String(partitionKey.hasCrossSiteAncestor),
    cookie.firstPartyDomain ?? "",
  ].join("|");
};

/**
 * Counts cookies per identity key over the results of one or more
 * cookies.getAll calls. Each call lists a cookie at most once, but two
 * calls can list the same cookie (a site's domain query and its partition
 * query), so a key's count is its highest count in any one list: cookies
 * sharing a key share domain and partition, so one query that finds any of
 * them finds them all.
 */
const countCookiesByKey = (
  lists: browser.cookies.Cookie[][]
): Map<string, number> => {
  const counts = new Map<string, number>();
  for (const list of lists) {
    const inList = new Map<string, number>();
    for (const cookie of list) {
      const key = cookieIdentityKey(cookie);
      inList.set(key, (inList.get(key) ?? 0) + 1);
    }
    for (const [key, n] of inList) {
      counts.set(key, Math.max(counts.get(key) ?? 0, n));
    }
  }
  return counts;
};

/**
 * Keeps the removals whose cookie is really gone.
 *
 * Chrome's cookies.remove resolves with the details it was given even when
 * no cookie matched, so a silent miss there looked like a removal: one
 * #464 cleanup logged 29 cookies as removed while 20 were still present.
 * On Chrome this reads each touched store once more and, per identity key,
 * keeps as many removals as cookies disappeared. A cookie a page set again
 * in between counts as not removed, since it is there. Firefox resolves
 * null on a miss, so its result already holds and nothing is read again.
 *
 * @param attempted Removals whose cookies.remove resolved non-null.
 * @param cookieOf The cookie each removal targeted.
 * @param enumerated The cookies.getAll results the removals were picked
 *   from, read before removing. Defaults to the targeted cookies.
 */
export const confirmRemovedCookies = async <T>(
  attempted: T[],
  cookieOf: (item: T) => browser.cookies.Cookie,
  enumerated: browser.cookies.Cookie[][] = [attempted.map(cookieOf)],
  debug = false
): Promise<T[]> => {
  if (browserCapabilities.cookieRemoveReportsMisses || attempted.length === 0)
    return attempted;
  const before = countCookiesByKey(enumerated);
  const remainingLists: browser.cookies.Cookie[][] = [];
  // A store that cannot be read again keeps what cookies.remove reported.
  const unreadable = new Set<string>();
  for (const storeId of new Set(attempted.map((i) => cookieOf(i).storeId))) {
    try {
      remainingLists.push(
        (await browser.cookies.getAll(
          withAllPartitions(withAnyFirstPartyDomain({ storeId }))
        )) || []
      );
    } catch (e: unknown) {
      unreadable.add(storeId);
      adcpLog(
        {
          msg: `CleanupService.confirmRemovedCookies: could not read store ${storeId} again; keeping what cookies.remove reported.`,
          type: "warn",
          x: e instanceof Error ? e.message : e,
        },
        debug
      );
    }
  }
  const remaining = countCookiesByKey(remainingLists);
  // Per key, how many of its removals can still be counted as gone.
  const gone = new Map<string, number>();
  return attempted.filter((item) => {
    const cookie = cookieOf(item);
    if (unreadable.has(cookie.storeId)) return true;
    const key = cookieIdentityKey(cookie);
    if (!gone.has(key)) {
      gone.set(
        key,
        Math.max(0, (before.get(key) ?? 0) - (remaining.get(key) ?? 0))
      );
    }
    const left = gone.get(key) as number;
    if (left === 0) {
      adcpLog(
        {
          msg: "CleanupService.confirmRemovedCookies: cookies.remove resolved but the cookie is still there:",
          type: "warn",
          x: {
            name: cookie.name,
            domain: cookie.domain,
            path: cookie.path,
            partitionKey: cookie.partitionKey,
          },
        },
        debug
      );
      return false;
    }
    gone.set(key, left - 1);
    return true;
  });
};

/** Clean cookies */
export const cleanCookies = async (
  state: State,
  markedForDeletion: CleanReasonObject[],
  /**
   * The cookies.getAll results the cookies were picked from, read before
   * removing (see confirmRemovedCookies). Defaults to the marked cookies.
   */
  enumerated?: browser.cookies.Cookie[][]
): Promise<{
  /** The subset whose cookies.remove actually removed something. */
  removed: CleanReasonObject[];
  failedCount: number;
  firstError?: unknown;
}> => {
  const debug = getSetting(state, SettingID.DEBUG_MODE) as boolean;
  // cookies.remove resolves with the removed cookie's details, resolves
  // null when it could not remove (e.g. the cookie is already gone), and
  // rejects on invalid arguments — only a non-null result is a removal.
  const results = await Promise.allSettled(
    markedForDeletion.map((obj) => {
      const cookieProperties = obj.cookie;
      const cookieRemove = {
        storeId: cookieProperties.storeId,
        name: cookieProperties.name,
        url: cookieProperties.preparedCookieDomain,
        // Firefox cookies carry their firstPartyDomain; remove must echo
        // it back or the removal misses under FPI. Chrome cookies never
        // have the property, so the key stays absent there.
        ...(cookieProperties.firstPartyDomain !== undefined && {
          firstPartyDomain: cookieProperties.firstPartyDomain,
        }),
        // Partitioned cookies must be removed with their EXACT enumerated
        // partitionKey, passed verbatim (future Chrome fields like
        // hasCrossSiteAncestor ride along untouched).
        ...(cookieProperties.partitionKey !== undefined && {
          partitionKey: cookieProperties.partitionKey,
        }),
      };
      // url: "http://domain.com" + cookies[i].path
      adcpLog(
        {
          msg: "CleanupService.cleanCookies: Cookie being removed through browser.cookies.remove via Promises:",
          x: cookieRemove,
        },
        debug
      );
      return removeCookieAtEveryScheme(cookieRemove, cookieProperties);
    })
  );
  const resolved: CleanReasonObject[] = [];
  let firstError: unknown;
  results.forEach((result, i) => {
    if (result.status === "fulfilled" && result.value) {
      resolved.push(markedForDeletion[i]);
      return;
    }
    if (result.status === "rejected" && firstError === undefined) {
      firstError = result.reason;
    }
    adcpLog(
      {
        msg: `CleanupService.cleanCookies: cookie was NOT removed (${
          result.status === "rejected" ? "rejected" : "null result"
        }):`,
        type: "warn",
        x: {
          cookie: markedForDeletion[i].cookie.name,
          hostname: markedForDeletion[i].cookie.hostname,
          reason: result.status === "rejected" ? `${result.reason}` : null,
        },
      },
      debug
    );
  });
  // Chrome resolves non-null on a miss too, so a non-null result is only a
  // candidate there until the store is read again.
  const removed = await confirmRemovedCookies(
    resolved,
    (obj) => obj.cookie,
    enumerated ?? [markedForDeletion.map((obj) => obj.cookie)],
    debug
  );
  return {
    removed,
    failedCount: markedForDeletion.length - removed.length,
    firstError,
  };
};

// Cleanup of all cookies for domain.
export const clearCookiesForThisDomain = async (
  state: State,
  tab: browser.tabs.Tab
): Promise<boolean> => (await deleteCookiesForThisDomain(state, tab)) > 0;

/**
 * Deletes the tab's site's cookies and returns how many are really gone,
 * which the popup's result line names (#700).
 */
export const deleteCookiesForThisDomain = async (
  state: State,
  tab: browser.tabs.Tab
): Promise<number> => {
  const hostname = getHostname(tab.url);
  // The tab's own store: an incognito Chrome tab's is "1", not the
  // regular store cookies.getAll defaults to (#474).
  const storeId = tabCookieStoreId(tab);
  const domainCookies = await browser.cookies.getAll(
    withAllPartitions(
      withAnyFirstPartyDomain({
        domain: hostname,
        storeId,
      })
    )
  );
  // Manual per-site clean also empties this site's partition bucket:
  // third-party cookies partitioned UNDER this top-level site (TCP/CHIPS).
  const partitionedCookies: browser.cookies.Cookie[] = [];
  for (const topLevelSite of topLevelSiteCandidates(hostname, tab.url)) {
    partitionedCookies.push(
      ...(await browser.cookies.getAll(
        withAnyFirstPartyDomain({
          partitionKey: { topLevelSite },
          storeId,
        })
      ))
    );
  }
  // Filter out our own ADCP marker cookie that cleans up other Browsing Data
  const cookies = dedupeCookies([
    ...domainCookies,
    ...partitionedCookies,
  ]).filter((c) => c.name !== ADCPCOOKIENAME);

  if (cookies.length > 0) {
    const resolved: browser.cookies.Cookie[] = [];
    for (const cookie of cookies) {
      const r = await removeCookieAtEveryScheme(
        {
          name: cookie.name,
          storeId: cookie.storeId,
          url: prepareCookieDomain(cookie),
          ...(cookie.firstPartyDomain !== undefined && {
            firstPartyDomain: cookie.firstPartyDomain,
          }),
          ...(cookie.partitionKey !== undefined && {
            partitionKey: cookie.partitionKey,
          }),
        },
        cookie
      );
      if (r) resolved.push(cookie);
    }
    // Count only cookies that are really gone (Chrome resolves non-null on
    // a miss too). Twins under one identity key are counted from the raw
    // lists, since dedupeCookies keeps one of them.
    const cookieDeletedCount = (
      await confirmRemovedCookies(
        resolved,
        (cookie) => cookie,
        [domainCookies, partitionedCookies],
        getSetting(state, SettingID.DEBUG_MODE) as boolean
      )
    ).length;
    showNotification(
      {
        duration: getSetting(state, SettingID.NOTIFY_DURATION) as number,
        msg: `${browser.i18n.getMessage("manualCleanSuccess", [
          browser.i18n.getMessage("cookiesText"),
          hostname,
        ])}\n${browser.i18n.getMessage("manualCleanRemoved", [
          cookieDeletedCount.toString(),
          cookies.length.toString(),
        ])}`,
      },
      getSetting(state, SettingID.NOTIFY_MANUAL) as boolean
    );

    return cookieDeletedCount;
  }

  showNotification(
    {
      duration: getSetting(state, SettingID.NOTIFY_DURATION) as number,
      msg: `${browser.i18n.getMessage("manualCleanNothing", [
        browser.i18n.getMessage("cookiesText"),
        hostname,
      ])}`,
    },
    getSetting(state, SettingID.NOTIFY_MANUAL) as boolean
  );

  return 0;
};

/**
 * Injected into the target tab by clearLocalStorageForThisDomain. Serialized
 * by chrome.scripting, so it must stay fully self-contained: no closure
 * references, no imports.
 */
function clearTabStorages(): { local: number; session: number } {
  const r = {
    local: window.localStorage.length,
    session: window.sessionStorage.length,
  };
  window.localStorage.clear();
  window.sessionStorage.clear();
  return r;
}

export const clearLocalStorageForThisDomain = async (
  state: State,
  tab: browser.tabs.Tab
): Promise<boolean> => {
  // MV3: tabs.executeScript with inline code no longer exists; scripting
  // requires an explicit tab id and a serializable function.
  try {
    let local = 0;
    let session = 0;
    const result = await browser.scripting.executeScript({
      target: { tabId: tab.id as number, allFrames: true },
      func: clearTabStorages,
    });
    result.forEach((frame) => {
      // The polyfill types frame.result as unknown; clearTabStorages is the
      // only function we inject, so the shape is known.
      const counts = frame.result as
        { local: number; session: number } | undefined;
      local += counts?.local ?? 0;
      session += counts?.session ?? 0;
    });
    showNotification(
      {
        duration: getSetting(state, SettingID.NOTIFY_DURATION) as number,
        msg: `${browser.i18n.getMessage("manualCleanSuccess", [
          browser.i18n.getMessage("localStorageText"),
          getHostname(tab.url),
        ])}\n${browser.i18n.getMessage("removeStorageCount", [
          local.toString(),
          browser.i18n.getMessage("localStorageText"),
        ])}\n${browser.i18n.getMessage("removeStorageCount", [
          session.toString(),
          browser.i18n.getMessage("sessionStorageText"),
        ])}`,
      },
      getSetting(state, SettingID.NOTIFY_MANUAL) as boolean
    );
    return true;
  } catch (e: unknown) {
    if (e instanceof Error) {
      throwErrorNotification(
        e,
        getSetting(state, SettingID.NOTIFY_DURATION) as number
      );
    }
    await sleep(750);
    showNotification({
      duration: getSetting(state, SettingID.NOTIFY_DURATION) as number,
      msg: `${browser.i18n.getMessage("manualCleanNothing", [
        browser.i18n.getMessage("localStorageText"),
        getHostname(tab.url),
      ])}`,
    });
    return false;
  }
};

/**
 * Every host and port of the site (same registrable domain as hostname)
 * that holds a marker cookie in storeId: the pages and same-site frames
 * whose storage a site-wide manual wipe must reach, on top of the hostname
 * itself. The port is the one the marker was set from ("" for a default
 * port, markerCookiePort). Empty when the lookup fails; the wipe then
 * still covers the hostname.
 */
export const getSiteDataMarkers = async (
  hostname: string,
  storeId?: string
): Promise<{ host: string; port: string }[]> => {
  const mainDomain = extractMainDomain(trimDot(hostname.trim()));
  if (mainDomain === "") return [];
  try {
    const markers =
      (await browser.cookies.getAll(
        withAnyFirstPartyDomain({
          domain: mainDomain,
          name: ADCPCOOKIENAME,
          storeId,
        })
      )) ?? [];
    const found = new Map<string, { host: string; port: string }>();
    for (const c of markers) {
      const host = trimDot(c.domain.trim()).toLowerCase();
      if (host === "" || extractMainDomain(host) !== mainDomain) continue;
      const port = markerCookiePort(c);
      found.set(`${host}|${port}`, { host, port });
    }
    return [...found.values()];
  } catch {
    return [];
  }
};

/**
 * The hosts of getSiteDataMarkers, each once whatever ports it was used
 * on: what a site-wide wipe names in its notification.
 */
export const getSiteDataMarkerHosts = async (
  hostname: string,
  storeId?: string
): Promise<string[]> => [
  ...new Set((await getSiteDataMarkers(hostname, storeId)).map((m) => m.host)),
];

export const clearSiteDataForThisDomain = async (
  state: State,
  siteData: SiteDataType | "All",
  hostname: string,
  // The tab URL's explicit port when the caller has one — a non-default
  // port is part of the origin that browsingData removals are scoped to.
  port = "",
  // The tab's raw cookie store, where the site's marker cookies are looked
  // up (tabCookieStoreId). Omitted: the browser's default store.
  storeId?: string
): Promise<boolean> => {
  if (hostname.trim() === "") return false;
  const debug = getSetting(state, SettingID.DEBUG_MODE) as boolean;
  adcpLog(
    {
      msg: `CleanupService.clearSiteDataForThisDomain: Received ${siteData} clean request for ${hostname}.`,
    },
    debug
  );
  // The site's other hosts that stored data (its pages and same-site
  // frames carry marker cookies, #464) are part of "this site" too. Like
  // the rest of the manual actions, keep rules don't apply: the click
  // asks for this site's data to go.
  // Markers also carry the port they were set from (#574), so the wipe
  // reaches the storage of every port the site's hosts were used on,
  // including this host's other ports.
  const markers = await getSiteDataMarkers(hostname, storeId);
  const markerHosts = [
    ...new Set(
      markers.map((m) => m.host).filter((host) => host !== hostname.trim())
    ),
  ];
  const domains = [
    ...new Set([
      ...prepareCleanupScope(hostname, port),
      ...markers.flatMap((m) => prepareCleanupScope(m.host, m.port)),
    ]),
  ];
  // Notifications name hosts; the scope lists up to four origins each.
  const hosts = [hostname.trim(), ...markerHosts];
  if (siteData === "All") {
    // The consolidated notification and the returned success flag must
    // reflect what actually got removed — removeSiteData returns false on
    // failure (and shows its own error notification).
    const siteDataCleaned: string[] = [];
    for (const sd of SITEDATATYPES) {
      // Firefox cannot scope cache removal to hosts; skip the type there.
      if (sd === SiteDataType.CACHE && !browserCapabilities.cacheHostScopable)
        continue;
      if (await removeSiteData(state, sd, domains, debug, false)) {
        siteDataCleaned.push(
          browser.i18n.getMessage(`${siteDataToBrowser(sd)}Text`)
        );
      }
    }
    if (siteDataCleaned.length === 0) return false;
    // To consolidate the notification shown, we do it out here.
    showNotification(
      {
        duration: getSetting(state, SettingID.NOTIFY_DURATION) as number,
        msg: browser.i18n.getMessage("activityLogSiteDataDomainsText", [
          siteDataCleaned.join(", "),
          hosts.join(", "),
        ]),
        title: browser.i18n.getMessage("notificationTitleSiteData"),
      },
      getSetting(state, SettingID.NOTIFY_MANUAL) as boolean
    );
    return true;
  }
  if (
    siteData === SiteDataType.CACHE &&
    !browserCapabilities.cacheHostScopable
  ) {
    return false;
  }
  return removeSiteData(state, siteData, domains, debug, true, hosts);
};

export const removeSiteData = async (
  state: State,
  siteData: SiteDataType,
  domains: string[],
  debug: boolean,
  manual = false,
  // What the notification names; the scope list itself by default.
  displayDomains: string[] = domains,
  // The one cookie store the removal is limited to (siteDataWipeStore);
  // undefined reaches every store.
  cookieStoreId?: string
): Promise<boolean> => {
  // Chrome's browsingData API scopes removals by origin; Firefox rejects
  // the origins key entirely and scopes by bare hostnames instead.
  const listName = browserCapabilities.browsingDataScoping;
  const sd = siteDataToBrowser(siteData);
  adcpLog(
    {
      msg: `CleanupService.removeSiteData: Cleanup of ${listName} for ${sd}${cookieStoreId === undefined ? "" : ` in ${cookieStoreId}`}:`,
      x: domains,
    },
    debug
  );
  try {
    // The scope key is per-target (`origins` is a key the
    // Firefox-schema-generated polyfill types don't even know about;
    // webext.d.ts intersects it back in for cross-browser call sites).
    await browser.browsingData.remove(
      {
        [listName]: domains,
        ...(cookieStoreId !== undefined && { cookieStoreId }),
      } as browser.browsingData.RemovalOptions,
      siteDataToRemovalTypes(siteData)
    );
    showNotification(
      {
        duration: getSetting(state, SettingID.NOTIFY_DURATION) as number,
        msg: browser.i18n.getMessage("activityLogSiteDataDomainsText", [
          browser.i18n.getMessage(`${sd}Text`),
          displayDomains.join(", "),
        ]),
        title: browser.i18n.getMessage("notificationTitleSiteData"),
      },
      manual && (getSetting(state, SettingID.NOTIFY_MANUAL) as boolean)
    );
    return true;
  } catch (e: unknown) {
    adcpLog(
      {
        msg: `CleanupService.removeSiteData:  browser.browsingData.remove of ${listName} for ${sd} returned an error:`,
        type: "error",
        x: e,
      },
      debug
    );
    if (e instanceof Error) {
      throwErrorNotification(
        e,
        getSetting(state, SettingID.NOTIFY_DURATION) as number
      );
    }

    return false;
  }
};

/** This will use the browsingData's hostname/origin attribute to delete any extra browsing data */
/**
 * Clears what Chromium files under the `cookies` removal type for each
 * site whose storage this cleanup just cleaned (#464). Edge keeps a small
 * record there per host (100 bytes on www.ebay.com.au and signup.) that
 * is not a cookie cookies.getAll can see, so removing the cookies one by
 * one never reaches it and the site stays listed in Edge's "All cookies
 * and site data". Only browsingData.remove with `cookies` clears it.
 *
 * That removal clears cookies for the whole registrable domain, kept ones
 * included, so it only runs for a site with no cookies left at all after
 * the cookie cleanup: on any of its hosts, in any partition, or
 * partitioned under it. Whatever is left was kept on purpose, and the
 * site is skipped (its record stays). Only Chromium's regular store:
 * Firefox scopes removals by hostname and shows no such record, and
 * Chrome cannot clear incognito data per site. Returns the sites cleared.
 *
 * Brave repeats this removal in each of its containers, whose cookies no
 * extension API can see (#655), so it is also what cleans a site's
 * container cookies, with cookies-only cleaning too. A container cookie a
 * keep rule protects never shows up in the lookup below, so a site is
 * also skipped while a keep rule could keep any of its cookies
 * (keepRuleCoveringSite): a rule that keeps only some cookie names
 * (#539) lets the site's marker and its other cookies go, and the lookup
 * would find nothing left.
 * @param siteDataDomains The cookie domains the site-data cleanup cleaned,
 * and the hosts whose marker cookies the cleanup removed.
 * @param state The State, for the keep rules.
 * @param greyCleanup Whether this is the startup cleanup, where Greylist
 * rules keep nothing but the cookie names they list.
 */
export const clearCookieTypeSiteData = async (
  siteDataDomains: string[],
  storeId: string,
  debug: boolean,
  state: State,
  greyCleanup: boolean
): Promise<string[]> => {
  if (browserCapabilities.browsingDataScoping !== "origins") return [];
  if (storeId !== "0") return [];
  const hostsBySite = new Map<string, Set<string>>();
  for (const domain of siteDataDomains) {
    const host = trimDot(domain.trim()).toLowerCase();
    const site = extractMainDomain(host);
    if (host === "" || site === "") continue;
    const hosts = hostsBySite.get(site) ?? new Set<string>([site]);
    hosts.add(host);
    hostsBySite.set(site, hosts);
  }
  const cleared: string[] = [];
  for (const [site, hosts] of hostsBySite) {
    const rule = keepRuleCoveringSite(state, storeId, site, hosts, greyCleanup);
    if (rule !== undefined) {
      adcpLog(
        {
          msg: `CleanupService.clearCookieTypeSiteData: a keep rule could keep cookies of ${site}; leaving its cookie-type site data alone.`,
          x: { expression: rule.expression, listType: rule.listType },
        },
        debug
      );
      continue;
    }
    try {
      const left = [
        ...((await browser.cookies.getAll(
          withAllPartitions(withAnyFirstPartyDomain({ domain: site, storeId }))
        )) ?? []),
      ];
      for (const topLevelSite of topLevelSiteCandidates(site)) {
        left.push(
          ...((await browser.cookies.getAll(
            withAnyFirstPartyDomain({ partitionKey: { topLevelSite }, storeId })
          )) ?? [])
        );
      }
      if (left.length > 0) {
        adcpLog(
          {
            msg: `CleanupService.clearCookieTypeSiteData: ${site} still has cookies; leaving its cookie-type site data alone.`,
            x: { cookiesLeft: left.length },
          },
          debug
        );
        continue;
      }
      const origins = [
        ...new Set([...hosts].flatMap((host) => prepareCleanupScope(host))),
      ];
      // A cookie the site sets between the lookup and this call is the
      // only kept cookie this could take; nothing of the site is open.
      await browser.browsingData.remove(
        { origins } as browser.browsingData.RemovalOptions,
        { cookies: true }
      );
      cleared.push(site);
    } catch (e: unknown) {
      adcpLog(
        {
          msg: `CleanupService.clearCookieTypeSiteData: clearing ${site} failed.`,
          type: "error",
          x: e instanceof Error ? e.message : e,
        },
        debug
      );
    }
  }
  return cleared;
};

/**
 * Whether a keep rule could keep a cookie named anything under the cleanup
 * at hand: a rule that keeps no cookie name (all names unchecked) keeps
 * nothing, and at the startup cleanup a Greylist rule only keeps the names
 * it lists. Mirrors isSafeToClean's checks for a matched rule.
 */
const ruleKeepsSomeCookie = (
  rule: Expression,
  greyCleanup: boolean
): boolean => {
  const namesKeepSome =
    rule.cookieNames === undefined || rule.cookieNames.length > 0;
  if (greyCleanup && rule.listType === ListType.GREY) {
    return !undefinedIsTrue(rule.cleanAllCookies) && namesKeepSome;
  }
  return undefinedIsTrue(rule.cleanAllCookies) || namesKeepSome;
};

/**
 * The first keep rule of storeId's list that could keep a cookie of site
 * (a registrable domain), if any (#655). clearCookieTypeSiteData's removal
 * clears the whole site, in Brave's containers too, where the cookies
 * themselves cannot be looked at. So a rule counts when it matches the
 * site or any of the hosts the cleanup saw (each page host carries a
 * marker), or when a plain-domain rule names a host of the site, such as
 * a rule for accounts.example.com while only www.example.com was visited
 * in the regular store. A regular expression, or a rule ending in a
 * wildcard, is only judged on the hosts the cleanup saw.
 */
export const keepRuleCoveringSite = (
  state: State,
  storeId: string,
  site: string,
  hosts: Iterable<string>,
  greyCleanup: boolean
): Expression | undefined => {
  const listKey = effectiveListKey(state, storeId);
  const rules = (state.lists[listKey] ?? []).filter((rule) =>
    ruleKeepsSomeCookie(rule, greyCleanup)
  );
  if (rules.length === 0) return undefined;
  const ruleLists = { [listKey]: rules };
  for (const host of new Set([site, ...hosts])) {
    const matched = getMatchedExpressions(ruleLists, listKey, host)[0];
    if (matched !== undefined) return matched;
  }
  return rules.find((rule) => {
    const exp = rule.expression.trim();
    if (exp.startsWith("/") && exp.endsWith("/")) return false;
    // What follows the last wildcard is the end of every host the rule
    // matches: *.example.com and mail*.example.com both end in example.com.
    const tail = trimDot(exp.slice(exp.lastIndexOf("*") + 1)).toLowerCase();
    return tail !== "" && extractMainDomain(tail) === site;
  });
};

export const otherBrowsingDataCleanup = async (
  state: State,
  isSafeToCleanObjects: CleanReasonObject[],
  openTabDomains: Record<string, string[]> = {},
  embeddedMainDomains: ReadonlySet<string> = new Set(),
  // Per raw store id, as in cleanSiteData.
  embeddedByStore: ReadonlyMap<string, ReadonlySet<string>> = new Map()
): Promise<ActivityLog["browsingDataCleanup"]> => {
  const debug = getSetting(state, SettingID.DEBUG_MODE) as boolean;
  const browsingDataResult: ActivityLog["browsingDataCleanup"] = {};
  // Cache is not host-scopable on Firefox; the setting is hidden there
  // and the type is skipped regardless of any imported settings value.
  if (
    getSetting(state, SettingID.CLEANUP_CACHE) &&
    browserCapabilities.cacheHostScopable
  ) {
    browsingDataResult[SiteDataType.CACHE] = await cleanSiteData(
      state,
      SiteDataType.CACHE,
      isSafeToCleanObjects,
      debug,
      openTabDomains,
      embeddedMainDomains,
      embeddedByStore
    );
  }
  if (getSetting(state, SettingID.CLEANUP_INDEXEDDB)) {
    browsingDataResult[SiteDataType.INDEXEDDB] = await cleanSiteData(
      state,
      SiteDataType.INDEXEDDB,
      isSafeToCleanObjects,
      debug,
      openTabDomains,
      embeddedMainDomains,
      embeddedByStore
    );
  }
  if (getSetting(state, SettingID.CLEANUP_LOCALSTORAGE)) {
    browsingDataResult[SiteDataType.LOCALSTORAGE] = await cleanSiteData(
      state,
      SiteDataType.LOCALSTORAGE,
      isSafeToCleanObjects,
      debug,
      openTabDomains,
      embeddedMainDomains,
      embeddedByStore
    );
  }
  if (getSetting(state, SettingID.CLEANUP_PLUGINDATA)) {
    browsingDataResult[SiteDataType.PLUGINDATA] = await cleanSiteData(
      state,
      SiteDataType.PLUGINDATA,
      isSafeToCleanObjects,
      debug,
      openTabDomains,
      embeddedMainDomains,
      embeddedByStore
    );
  }
  if (getSetting(state, SettingID.CLEANUP_SERVICEWORKERS)) {
    browsingDataResult[SiteDataType.SERVICEWORKERS] = await cleanSiteData(
      state,
      SiteDataType.SERVICEWORKERS,
      isSafeToCleanObjects,
      debug,
      openTabDomains,
      embeddedMainDomains,
      embeddedByStore
    );
  }

  return browsingDataResult;
};

/**
 * Filters incoming objects with the site data to clean. (From Autoclean trigger)
 * @param state The State.
 * @param siteData The site data type
 * @param cleanReasonObjects Objects returned from isSafeToClean()
 * @param debug True if debug mode.
 */
/**
 * Cross-store guard for storage wipes. A wipe without a cookieStoreId is
 * container-blind: Chrome has no per-store scoping, and Firefox honors
 * the key only for cookies, localStorage and IndexedDB, and ignores
 * firefox-private for storage (browserCapabilities.storeScopedSiteDataTypes,
 * siteDataWipeStore). This guard was first written (#281) on the belief
 * that Firefox honored it for cookies only; #504 found otherwise, and the
 * types it can scope now go through isDomainProtectedInStore instead. For
 * every other wipe, wiping a domain's storage because its cookies
 * qualified in ONE store destroys that domain's storage in EVERY
 * container. So: if any other store's expression list still protects the
 * domain for this site-data type, or the domain is open in any store's
 * tab, its hostname must stay out of the removal scope. (The manual
 * per-site actions stay unguarded on purpose — an explicit "clean this
 * site now" click wins.)
 *
 * On Firefox a wipe is partition-blind as well: it empties the host's
 * storage as a site of its own and inside every site that embeds it. So
 * a domain that a still-open site embeds stays out of the scope too.
 */
export const isDomainProtectedInAnyStore = (
  state: State,
  openTabDomains: Record<string, string[]>,
  domain: string,
  siteData: SiteDataType,
  // Main domains that pages of still-open sites embed
  // (mainDomainsEmbeddedInOpenSites).
  embeddedMainDomains: ReadonlySet<string> = new Set()
): boolean => {
  const hostname = trimDot(domain.trim());
  if (hostname === "") return false;
  for (const storeKey of Object.keys(state.lists)) {
    const matched = getMatchedExpressions(state.lists, storeKey, hostname)[0];
    if (!matched) continue;
    // An expression whose cleanSiteData explicitly marks this type wants
    // it cleaned even where cookies are kept ("keep cookies, clear
    // storage"); any other match protects the domain's storage.
    const markedForCleaning = (matched.cleanSiteData ?? []).includes(siteData);
    if (!markedForCleaning) return true;
  }
  return isDomainInUseInAnyStore(openTabDomains, embeddedMainDomains, domain);
};

/**
 * The cookie store a wipe of this site-data type is limited to when it
 * cleans up after a cookie of storeId, or undefined for a wipe that
 * reaches every store. Firefox limits localStorage and IndexedDB to one
 * container (or to no container) with cookieStoreId (#504): a keep rule
 * for YouTube in one container then no longer stops the cleanup of
 * YouTube's storage outside it. firefox-private is left out: given it,
 * Firefox removes no storage at all (Firefox 158), while a wipe without
 * it still reaches the private window's IndexedDB.
 */
export const siteDataWipeStore = (
  siteData: SiteDataType,
  storeId: string
): string | undefined =>
  browserCapabilities.storeScopedSiteDataTypes.includes(siteData) &&
  storeId !== "" &&
  storeId !== "firefox-private"
    ? storeId
    : undefined;

/**
 * The guard for a wipe limited to one store (siteDataWipeStore): only
 * that store's own keep list (the Default list while separate container
 * lists are off) and its own open tabs and embedding sites count, because
 * the wipe leaves every other store's storage alone. A match whose
 * cleanSiteData marks this type still allows the wipe, as in
 * isDomainProtectedInAnyStore.
 * @param embeddedMainDomains Main domains still-open sites of THIS store
 * embed (mainDomainsEmbeddedInOpenSites over this store's cookies).
 */
export const isDomainProtectedInStore = (
  state: State,
  storeId: string,
  openTabDomains: Record<string, string[]>,
  domain: string,
  siteData: SiteDataType,
  embeddedMainDomains: ReadonlySet<string> = new Set()
): boolean => {
  const hostname = trimDot(domain.trim());
  if (hostname === "") return false;
  const matched = returnMatchedExpressionObject(state, storeId, hostname);
  if (matched && !(matched.cleanSiteData ?? []).includes(siteData)) {
    return true;
  }
  return isDomainInUseInAnyStore(
    { [storeId]: openTabDomains[storeId] ?? [] },
    embeddedMainDomains,
    domain
  );
};

/**
 * The main domains of the hosts that pages of still-open sites embed as
 * cross-site frames. Such a host has a marker cookie in the partition of
 * the site that embeds it (TabEvents.onFrameResponse), and isSafeToClean
 * keeps a partitioned cookie while its top-level site has an open tab.
 * Where no marker is partitioned (Chrome, First-Party Isolation) the set
 * is empty.
 *
 * Storage wipes are per host and reach every partition (and every store),
 * so wiping youtube.com because the Reddit tab closed would also empty the
 * YouTube player of another site that is still open (#504).
 * @param cleanReasonObjects isSafeToClean results of every store.
 */
export const mainDomainsEmbeddedInOpenSites = (
  cleanReasonObjects: CleanReasonObject[]
): Set<string> => {
  const embedded = new Set<string>();
  for (const obj of cleanReasonObjects) {
    if (
      obj.reason === ReasonKeep.OpenTabs &&
      obj.cookie.name === ADCPCOOKIENAME &&
      obj.cookie.partitionKey?.topLevelSite
    ) {
      const mainDomain = extractMainDomain(trimDot(obj.cookie.domain.trim()));
      if (mainDomain !== "") embedded.add(mainDomain);
    }
  }
  return embedded;
};

/**
 * Whether a domain's site is in use right now, in any store: open in a
 * tab, or embedded as a cross-site frame by a site that is. Its storage
 * must not be wiped then, whichever store's cookies asked for the wipe.
 * Checked by main domain, like open tabs everywhere else: a wipe for one
 * host also names the registrable domain and its www host
 * (prepareCleanupHostnames).
 */
export const isDomainInUseInAnyStore = (
  openTabDomains: Record<string, string[]>,
  embeddedMainDomains: ReadonlySet<string>,
  domain: string
): boolean => {
  const mainDomain = extractMainDomain(trimDot(domain.trim()));
  if (mainDomain === "") return false;
  return (
    embeddedMainDomains.has(mainDomain) ||
    Object.values(openTabDomains).some((tabDomains) =>
      tabDomains.includes(mainDomain)
    )
  );
};

/**
 * Whether a marker cookie that cleanup would remove stays for now. Its
 * removal is what puts its host's storage in a wipe, and the wipe is
 * skipped while the host's site is in use (isDomainInUseInAnyStore).
 * Removed anyway, nothing would ask for that storage again until the
 * host's next visit; kept, the cleanup after the site goes out of use
 * finds the marker and wipes then.
 */
export const isMarkerHeldForLaterWipe = (
  obj: CleanReasonObject,
  openTabDomains: Record<string, string[]>,
  embeddedMainDomains: ReadonlySet<string>
): boolean =>
  obj.cleanCookie &&
  obj.cookie.name === ADCPCOOKIENAME &&
  isDomainInUseInAnyStore(
    openTabDomains,
    embeddedMainDomains,
    obj.cookie.domain
  );

export const cleanSiteData = async (
  state: State,
  siteData: SiteDataType,
  cleanReasonObjects: CleanReasonObject[],
  debug: boolean,
  openTabDomains: Record<string, string[]> = {},
  embeddedMainDomains: ReadonlySet<string> = new Set(),
  // Per raw store id, the main domains that store's still-open sites
  // embed, for wipes limited to one store (siteDataWipeStore). A store
  // missing here falls back to embeddedMainDomains, every store's, which
  // protects more.
  embeddedByStore: ReadonlyMap<string, ReadonlySet<string>> = new Map()
): Promise<string[]> => {
  // The domains to wipe, per store the wipe is limited to; the undefined
  // key is a wipe that reaches every store. Each domain comes with the
  // port its marker cookie was set from ("" for other cookies).
  const domainsByStore = new Map<
    string | undefined,
    { domain: string; port: string; includeSiteHosts: boolean }[]
  >();
  for (const obj of cleanReasonObjects) {
    if (!filterSiteData(obj, siteData, debug)) continue;
    const domain = obj.cookie.domain;
    if (domain.trim() === "") continue;
    const wipeStore = siteDataWipeStore(siteData, obj.cookie.storeId);
    const isProtected = (host: string): boolean =>
      wipeStore === undefined
        ? isDomainProtectedInAnyStore(
            state,
            openTabDomains,
            host,
            siteData,
            embeddedMainDomains
          )
        : isDomainProtectedInStore(
            state,
            wipeStore,
            openTabDomains,
            host,
            siteData,
            embeddedByStore.get(wipeStore) ?? embeddedMainDomains
          );
    if (isProtected(domain)) continue;
    // On Firefox the wipe also names the registrable domain and its www
    // host (prepareCleanupHostnames). A keep rule may cover those while it
    // does not cover this host: an exact rule for youtube.com and a cleaned
    // m.youtube.com. They stay out of the scope then (#603).
    const includeSiteHosts = !isProtected(
      extractMainDomain(trimDot(domain.trim()))
    );
    domainsByStore.set(wipeStore, [
      ...(domainsByStore.get(wipeStore) ?? []),
      { domain, port: markerCookiePort(obj.cookie), includeSiteHosts },
    ]);
  }

  const cleaned: string[] = [];
  for (const [wipeStore, entries] of domainsByStore) {
    const cleanList: string[] = [];
    for (const { domain, port, includeSiteHosts } of entries) {
      // Cookies are host-scoped, so a site's own cookies carry no port.
      // Its marker cookies do (markerCookieValue): one per port its pages
      // and frames loaded from, so storage on a non-default port, a NAS at
      // 192.168.1.8:5000 say, is in the scope as well (#574).
      cleanList.push(...prepareCleanupScope(domain, port, includeSiteHosts));
    }
    if (cleanList.length === 0) continue;
    const r = await removeSiteData(
      state,
      siteData,
      [...new Set(cleanList)],
      debug,
      false,
      undefined,
      wipeStore
    );
    if (r) {
      cleaned.push(...entries.map((entry) => entry.domain));
    }
  }
  return cleaned;
};

/** Setup SiteData cleaning.  Undefined will not be cleaned. */
export const parseCleanSiteData = (bool?: boolean): boolean => {
  return bool === undefined ? false : bool;
};

/** Filter the deleted cookies from site data type */
export const filterSiteData = (
  obj: CleanReasonObject,
  siteData: SiteDataType,
  debug = false
): boolean => {
  const notProtectedByOpenTab = obj.reason !== ReasonKeep.OpenTabs;
  // No rule keeps the cookie. A cookie partitioned under a site no rule
  // keeps counts too, whatever its own host's rule says (#511): that rule
  // still protects the host's storage from the wipe, through
  // isDomainProtectedInAnyStore. So does a cookie partitioned under a kept
  // site whose rule does not keep third-party cookies (#692).
  const notInAnyLists =
    obj.reason === ReasonClean.NoMatchedExpression ||
    obj.reason === ReasonClean.StartupNoMatchedExpression ||
    obj.reason === ReasonClean.PartitionNotKept ||
    obj.reason === ReasonClean.ThirdPartyNotKept;
  const isExpiredNotRestart = obj.reason === ReasonClean.ExpiredCookie;
  const isExpiredRestart = obj.reason === ReasonClean.ExpiredCookieRestart;
  const isCADCookieNoExpression =
    (obj.reason === ReasonClean.CADSiteDataCookie ||
      obj.reason === ReasonClean.CADSiteDataCookieRestart) &&
    obj.expression === undefined;
  const nonBlankCookieHostName = obj.cookie.hostname.trim() !== "";
  const cleanSiteDataInExpression = parseCleanSiteData(
    obj.expression?.cleanSiteData?.includes(siteData)
  );
  const isRestartCleanup =
    (isExpiredRestart && obj.expression?.listType === ListType.GREY) ||
    (obj.reason === ReasonClean.CADSiteDataCookieRestart &&
      obj.expression?.listType === ListType.GREY) ||
    obj.reason === ReasonClean.StartupCleanupAndGreyList;
  const canCleanSiteData =
    isCADCookieNoExpression || cleanSiteDataInExpression || isRestartCleanup;
  const cro: CleanReasonObject = {
    ...obj,
    cookie: {
      ...obj.cookie,
      value: debug ? "***" : obj.cookie.value,
    },
  };
  adcpLog(
    {
      msg: "CleanupService.filterSiteData: debug data.",
      x: {
        notProtectedByOpenTab,
        notInAnyLists,
        siteData,
        isExpiredNotRestart,
        isExpiredRestart,
        isCADCookieNoExpression,
        cleanSiteDataInExpression,
        isRestartCleanup,
        canCleanSiteData,
        nonBlankCookieHostName,
        notOpenTabAndCanClean: notProtectedByOpenTab && canCleanSiteData,
        CleanReasonObject: cro,
      },
    },
    debug
  );
  const r =
    (notInAnyLists || (notProtectedByOpenTab && canCleanSiteData)) &&
    nonBlankCookieHostName;
  adcpLog(
    {
      msg: `CleanupService.filterSiteData: ${siteData} cleanup returned ${r} for ${cro.cookie.hostname}`,
    },
    debug
  );
  return r;
};

/**
 * Store all tabs' host domains to prevent cookie deletion from those domains
 * returns empty object if we ignore all open Tabs
 * Tabs are grouped by RAW cookie store id — the same key space as
 * cookie.storeId, because isSafeToClean looks straight up
 * openTabDomains[cookie.storeId]: '0'/'1' on Chrome,
 * firefox-default/firefox-private/firefox-container-N on Firefox. A
 * mismatch here silently disables open-tab protection (cookies of open
 * sites get cleaned), which is exactly what happened upstream when tabs
 * were keyed by incognito flag while Firefox cookies carried firefox-*.
 */
export const returnContainersOfOpenTabDomains = async (
  ignoreOpenTabs: boolean,
  cleanDiscardedTabs: boolean
): Promise<Record<string, string[]>> => {
  if (ignoreOpenTabs) {
    // Cleaning open tabs on purpose: sites carried over a restart on
    // Firefox for Android count as open tabs, so they go too.
    await CarriedOpenTabs.forget();
    return {};
  }
  const tabs = await browser.tabs.query({
    windowType: "normal",
  });
  const openTabs: { [k: string]: Set<string> } = {};
  for (const tab of tabs) {
    if (isAWebpage(tab.url) && (!cleanDiscardedTabs || !tab.discarded)) {
      // Firefox exposes the tab's real store (containers included);
      // Chrome doesn't have tab.cookieStoreId, so rely on tab.incognito
      const cookieStoreId = tabCookieStoreId(tab);
      if (!openTabs[cookieStoreId]) {
        openTabs[cookieStoreId] = new Set<string>();
      }
      openTabs[cookieStoreId].add(extractMainDomain(getHostname(tab.url)));
    }
  }
  const openTabsArray: { [k: string]: string[] } = {};
  for (const id of Object.keys(openTabs)) {
    openTabsArray[id] = Array.from(openTabs[id]);
  }
  // Firefox for Android lists only the tabs it has loaded since starting,
  // so sites still open in tabs it has not restored yet are added back
  // (#534). A no-op everywhere else.
  return CarriedOpenTabs.protect(openTabsArray);
};

/**
 * Whether one store's judged cookies show that a cleanup skipped `site`
 * only because it is open (#700): some cookie of the site was kept for its
 * open tab (that check runs first in isSafeToClean), and judging it again
 * as if no tab were open would delete it. A cookie a keep rule saves, and
 * the ADCP marker cookie, do not count: the popup then has nothing to
 * offer to delete.
 */
export const siteSkippedForOpenTab = (
  state: State,
  storeId: string,
  isSafeToCleanObjects: CleanReasonObject[],
  site: CleanupSite,
  cleanupProperties: CleanupPropertiesInternal
): boolean => {
  if (storeId !== site.storeId) return false;
  return isSafeToCleanObjects.some(
    (obj) =>
      obj.reason === ReasonKeep.OpenTabs &&
      obj.cookie.name !== ADCPCOOKIENAME &&
      obj.cookie.mainDomain === site.mainDomain &&
      isSafeToClean(state, obj.cookie, {
        ...cleanupProperties,
        openTabDomains: {},
      }).cleanCookie
  );
};

/** Main function for cookie cleanup. Returns a list of domains that cookies and other site data were deleted from */
export const cleanCookiesOperation = async (
  state: State,
  cleanupProperties: CleanupProperties = {
    greyCleanup: false,
    ignoreOpenTabs: false,
  }
): Promise<Record<string, any>> => {
  // Main domains this cleanup removed cookies from, so a site that sets a
  // cookie again right after its cleanup gets another one (RecentCleanup).
  const cleanedMainDomains = new Set<string>();
  RecentCleanup.cleanupStarted();
  try {
    return await cleanCookiesInAllStores(
      state,
      cleanupProperties,
      cleanedMainDomains
    );
  } finally {
    RecentCleanup.cleanupFinished(cleanedMainDomains);
  }
};

const cleanCookiesInAllStores = async (
  state: State,
  cleanupProperties: CleanupProperties,
  cleanedMainDomains: Set<string>
): Promise<Record<string, any>> => {
  const debug = getSetting(state, SettingID.DEBUG_MODE) as boolean;
  const deletedSiteDataArrays: ActivityLog["browsingDataCleanup"] = {};
  const setOfDeletedDomainCookies = new Set<string>();
  const cachedResults: Required<ActivityLog> = {
    dateTime: new Date().toString(),
    recentlyCleaned: 0,
    storeIds: {},
    browsingDataCleanup: {},
    siteDataCleaned: false,
  };
  // Scrub private cookieStores (raw ids per browser plus the legacy
  // normalized key) so private-browsing domains never persist in results
  const storesIdsToScrub = ["private", "1", "firefox-private"];
  const openTabDomains = await returnContainersOfOpenTabDomains(
    cleanupProperties.ignoreOpenTabs,
    getSetting(state, SettingID.CLEAN_DISCARDED) as boolean
  );
  const newCleanupProperties: CleanupPropertiesInternal = {
    ...cleanupProperties,
    openTabDomains,
  };

  const cookieStoreIds = new Set<string>();
  // Set when the popup's site was kept only for its open tab (#700).
  let siteSkipped = false;

  // Manually add the browser's always-present stores;
  // getAllCookieStores only reports stores that have open tabs.
  if (browserCapabilities.supportsContextualIdentities) {
    // Firefox store ids.
    cookieStoreIds.add("firefox-default");
    if (await browser.extension.isAllowedIncognitoAccess()) {
      cookieStoreIds.add("firefox-private");
    }
    // Container stores with no open tabs are missing from
    // getAllCookieStores, so union in contextualIdentities.query. Upstream
    // skipped container stores wholesale when its container setting was
    // off, leaking their cookies forever (audit bug 6a) — here every
    // container is always enumerated; only the expression-list mapping
    // depends on the setting. The query rejects when the user disables
    // privacy.userContext.enabled: degrade to the other sources. Firefox
    // for Android has no contextualIdentities API to ask (#534).
    if (hasContainerApi()) {
      try {
        const identities = await browser.contextualIdentities.query({});
        for (const identity of identities) {
          cookieStoreIds.add(identity.cookieStoreId);
        }
      } catch (e: unknown) {
        adcpLog(
          {
            msg: "CleanupService.cleanCookiesOperation:  contextualIdentities.query rejected (containers disabled?). Continuing with the remaining stores.",
            x: e instanceof Error ? e.message : e,
          },
          debug
        );
      }
    }
  } else {
    // Chrome's default stores.
    cookieStoreIds.add("0");
    if (await browser.extension.isAllowedIncognitoAccess()) {
      cookieStoreIds.add("1");
    }
  }

  // Store cookieStoreIds from the cookies API
  const cookieStores = (await browser.cookies.getAllCookieStores()) || [];
  for (const store of cookieStores) {
    cookieStoreIds.add(store.id);
  }

  // Read and judge every cookieStore jar before anything is removed: a
  // storage wipe reaches every store, so what the open sites of one store
  // embed decides what may be wiped for all of them.
  const jars: {
    id: string;
    cookies: browser.cookies.Cookie[];
    isSafeToCleanObjects: CleanReasonObject[];
  }[] = [];
  for (const id of cookieStoreIds) {
    let cookies: browser.cookies.Cookie[] = [];
    try {
      cookies = await browser.cookies.getAll(
        withAllPartitions(
          withAnyFirstPartyDomain({
            storeId: id,
          })
        )
      );
    } catch (e: unknown) {
      if (e instanceof Error) {
        adcpLog(
          {
            msg: `CleanupService.cleanCookiesOperation:  browser.cookies.getAll for id: ${id} threw an error.`,
            type: "error",
            x: e.message,
          },
          true
        );
      }
    }

    // No cookies from specified container.  Skip rest of cleanup.
    if (!cookies || cookies.length === 0) continue;

    const isSafeToCleanObjects = cookies.map((cookie) => {
      return isSafeToClean(
        state,
        prepareCookie(cookie, debug),
        newCleanupProperties
      );
    });

    if (debug) {
      // We need deep copying object to as to not change actual cookies
      const sanitized: CleanReasonObject[] = isSafeToCleanObjects.map((obj) => {
        return {
          ...obj,
          cookie: {
            ...obj.cookie,
            value: "***",
          },
        };
      });
      adcpLog(
        {
          msg: "CleanupService.cleanCookiesOperation:  isSafeToCleanObjects Result",
          x: sanitized,
        },
        debug
      );
    }

    if (
      cleanupProperties.site &&
      !siteSkipped &&
      siteSkippedForOpenTab(
        state,
        id,
        isSafeToCleanObjects,
        cleanupProperties.site,
        newCleanupProperties
      )
    ) {
      siteSkipped = true;
    }

    jars.push({ id, cookies, isSafeToCleanObjects });
  }

  const embeddedMainDomains = mainDomainsEmbeddedInOpenSites(
    jars.flatMap((jar) => jar.isSafeToCleanObjects)
  );
  // The same per store, for the wipes limited to one store (#504).
  const embeddedByStore = new Map(
    jars.map((jar) => [
      jar.id,
      mainDomainsEmbeddedInOpenSites(jar.isSafeToCleanObjects),
    ])
  );

  // Clean for each cookieStore jar
  for (const { id, cookies, isSafeToCleanObjects } of jars) {
    const markedForDeletion = isSafeToCleanObjects.filter((obj) => {
      const r =
        obj.cleanCookie &&
        obj.cookie.hostname.trim() !== "" &&
        !isMarkerHeldForLaterWipe(obj, openTabDomains, embeddedMainDomains);
      adcpLog(
        {
          msg: `CleanupService.cleanCookiesOperation: Clean Cookies returned ${r} for ${obj.cookie.hostname}`,
        },
        debug
      );
      return r;
    });

    if (debug) {
      // We need deep copying object to as to not change actual cookies
      const sanitized: CleanReasonObject[] = markedForDeletion.map((obj) => {
        return {
          ...obj,
          cookie: {
            ...obj.cookie,
            value: "***",
          },
        };
      });
      adcpLog(
        {
          msg: "CleanupService.cleanCookiesOperation:  Cookies markedForDeletion Result",
          x: sanitized,
        },
        debug
      );
    }

    const cleanResult = await cleanCookies(state, markedForDeletion, [cookies]);
    if (cleanResult.firstError !== undefined) {
      // The old call here had no msg, which adcpLog silently drops.
      adcpLog(
        {
          msg: "CleanupService.cleanCookiesOperation: cookies.remove rejected:",
          type: "error",
          x: cleanResult.firstError,
        },
        true
      );
      if (cleanResult.firstError instanceof Error) {
        throwErrorNotification(
          cleanResult.firstError,
          getSetting(state, SettingID.NOTIFY_DURATION) as number
        );
      }
    }

    // The marker counts too: its removal is what cleans the site's storage.
    cleanResult.removed.forEach((obj) => {
      cleanedMainDomains.add(obj.cookie.mainDomain);
    });

    // Only cookies that were really removed count toward the log, the
    // counters, and the notification — a failed cookies.remove used to be
    // reported as cleaned. Extract away the ADCP internal Cookie too.
    const removedCookies = cleanResult.removed.filter((c) => {
      return c.cookie.name !== ADCPCOOKIENAME;
    });

    if (removedCookies.length !== 0) {
      cachedResults.storeIds[id] = removedCookies;
    }
    cachedResults.recentlyCleaned += removedCookies.length;
    removedCookies.forEach((obj) => {
      setOfDeletedDomainCookies.add(obj.cookie.hostname);
    });

    // Handle all other browsingData cleanups. A held marker asks for no
    // wipe yet: the cleanup that removes it wipes then. Its host is in use
    // in some store, which every wipe used to skip; a wipe limited to
    // another store would now go ahead at every cleanup until then.
    const storeResults = await otherBrowsingDataCleanup(
      state,
      isSafeToCleanObjects.filter(
        (obj) =>
          !isMarkerHeldForLaterWipe(obj, openTabDomains, embeddedMainDomains)
      ),
      openTabDomains,
      embeddedMainDomains,
      embeddedByStore
    );
    if (storeResults) {
      // On the Chrome build the hosts whose marker this cleanup removed
      // count too, with or without site-data cleaning: the removal is what
      // reaches cookies in Brave's containers (#655). Firefox passes only
      // what the site-data cleanup cleaned, as before.
      const removedMarkerHosts = browserCapabilities.markersWithoutSiteData
        ? cleanResult.removed
            .filter((obj) => obj.cookie.name === ADCPCOOKIENAME)
            .map((obj) => obj.cookie.hostname)
        : [];
      await clearCookieTypeSiteData(
        [
          ...Object.values(storeResults).flatMap((domains) => domains ?? []),
          ...removedMarkerHosts,
        ],
        id,
        debug,
        state,
        cleanupProperties.greyCleanup
      );
    }
    // Don't store domains for private browsing data
    if (storesIdsToScrub.includes(id) || !storeResults) continue;
    for (const sd of SITEDATATYPES) {
      if ((storeResults[sd] || []).length > 0) {
        cachedResults.siteDataCleaned = true;
        deletedSiteDataArrays[sd] = (deletedSiteDataArrays[sd] || []).concat(
          (storeResults[sd] as string[]).map((domain) => trimDot(domain))
        );
      }
    }
  }

  for (const sd of SITEDATATYPES) {
    cachedResults.browsingDataCleanup[sd] = deletedSiteDataArrays[sd]
      ? Array.from(new Set(deletedSiteDataArrays[sd] as string[]))
      : [];
  }

  for (const id of storesIdsToScrub) {
    delete cachedResults.storeIds[id];
  }

  return {
    cachedResults,
    // For the popup's result line (#700). Private stores count too: the
    // numbers go only to the popup that asked, never to the log.
    cleanedSites: cleanedMainDomains.size,
    setOfDeletedDomainCookies: Array.from(setOfDeletedDomainCookies),
    siteSkipped,
  };
};
