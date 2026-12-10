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

interface CleanupProperties {
  greyCleanup: boolean;
  ignoreOpenTabs: boolean;
  /**
   * The site the popup's Clean now was clicked on (#700): the cleanup then
   * reports whether it skipped that site only because it is open.
   */
  site?: CleanupSite;
}

/** A site in one cookie store, as the open-tab check sees it (#700). */
interface CleanupSite {
  /** extractMainDomain of the tab's hostname. */
  mainDomain: string;
  /** tabCookieStoreId of the tab. */
  storeId: string;
}

/**
 * What one cleanup deleted, for the popup's result line (#700). `cookies`
 * leaves out the ADCP marker cookie, like the notification; `sites` counts
 * the main domains anything was removed from, the marker included, since
 * its removal is what wipes a site's stored data.
 */
interface CleanupSummary {
  cookies: number;
  sites: number;
  /**
   * The requested site had cookies that only its open tab kept: no keep
   * rule would have saved them.
   */
  siteSkipped: boolean;
}

type ActivityLog = {
  dateTime: string;
  recentlyCleaned: number;
  storeIds: {
    [storeId: string]: CleanReasonObject[];
  };
  browsingDataCleanup?: {
    [siteDataType in SiteDataType]?: string[];
  };
  siteDataCleaned: boolean;
};

interface CleanupPropertiesInternal extends CleanupProperties {
  openTabDomains: { [k: string]: string[] };
}

// The enums live in ./enums.ts as real runtime objects (Bun.build cannot
// inline ambient const enums); these aliases keep the names usable in TYPE
// positions without imports. VALUE usage requires importing from enums.
declare type ReasonKeep = import("./enums").ReasonKeep;
declare type ReasonClean = import("./enums").ReasonClean;
declare type OpenTabStatus = import("./enums").OpenTabStatus;

interface CleanReasonObject {
  cached: boolean;
  cleanCookie: boolean;
  reason: ReasonKeep | ReasonClean;
  openTabStatus: OpenTabStatus;
  expression?: Expression;
  cookie: CookiePropertiesCleanup;
}

interface CookiePropertiesCleanup extends browser.cookies.Cookie {
  // The site whose open tabs protect the cookie: the main domain of its
  // own host, or of its partition's top-level site when it is partitioned.
  mainDomain: string;
  // The cookie's own host, which the expression lists are matched against.
  hostname: string;
  preparedCookieDomain: string;
}
