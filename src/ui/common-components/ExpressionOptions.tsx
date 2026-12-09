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
import { ListType, SiteDataType } from "@/typings/enums";
import ipaddr from "ipaddr.js";
import * as React from "react";
import { useDispatch, useStore } from "react-redux";
import { updateExpressionUI } from "@/redux/actions";
import { isPartitionKept, prepareCookie } from "@/services/cleanup-service";
import {
  cookieNameMatches,
  escapeCookieName,
  isCookieNamePattern,
  literalCookieName,
} from "@/services/cookie-name-patterns";
import {
  toRawStoreId,
  withAllPartitions,
  withAnyFirstPartyDomain,
} from "@/services/libs";

interface OwnProps {
  expression: Expression;
}

type ExpressionOptionsProps = OwnProps;

const trimDotAndStar = (str: string) => {
  const trimmed = str.replace(/^[.*]+|[.*]+$/g, "");
  if (trimmed === "") return undefined;
  return trimmed;
};

/**
 * cleanAllCookies => droplist
 * undefined => false
 * false => true
 * true => false
 */
const coerceBoolean = (bool: boolean | undefined) => {
  if (bool === undefined) return false;
  return !bool;
};

/**
 * A DaisyUI checkbox with a trailing label. The pre-#40 version drew
 * FontAwesome square icons with role="checkbox"; a real input needs no ARIA
 * plumbing. `hint` is a muted line under the label.
 */
const OptionCheckbox: React.FunctionComponent<{
  id: string;
  checked: boolean;
  onToggle: () => void;
  label: string;
  disabled?: boolean;
  hint?: string;
}> = ({ id, checked, onToggle, label, disabled, hint }) => (
  <label
    className={`flex items-start gap-2 py-0.5 ${disabled ? "" : "cursor-pointer"}`}
    htmlFor={id}
  >
    <input
      type="checkbox"
      id={id}
      className="checkbox mt-0.5 checkbox-sm"
      checked={checked}
      disabled={disabled}
      onChange={onToggle}
    />
    <span className="min-w-0 break-all">
      {label}
      {hint && (
        <span className="block text-xs text-base-content/60">{hint}</span>
      )}
    </span>
  </label>
);

function ExpressionOptions(props: ExpressionOptionsProps) {
  const { expression } = props;
  const dispatch = useDispatch<any>();
  const store = useStore<State>();
  const [cookies, setCookies] = React.useState<browser.cookies.Cookie[]>([]);
  const [newCookieName, setNewCookieName] = React.useState("");

  const getAllCookies = async () => {
    const exp = expression.expression;
    let foundCookies: browser.cookies.Cookie[] = [];
    if (exp.startsWith("/") && exp.endsWith("/")) {
      // Treat expression as regular expression.  Get all cookies then regex domain.
      const allCookies = await browser.cookies.getAll(
        withAllPartitions(
          withAnyFirstPartyDomain({
            storeId: toRawStoreId(expression.storeId),
          })
        )
      );
      if (exp.slice(1).startsWith("file:")) {
        // Regex with Local Directories
        const regExp = new RegExp(exp.slice(8, -1)); // take out file://
        foundCookies = allCookies.filter(
          (cookie) => cookie.domain === "" && regExp.test(cookie.path)
        );
      } else {
        const regExp = new RegExp(exp.slice(1, -1));
        foundCookies = allCookies.filter((cookie) =>
          regExp.test(cookie.domain)
        );
      }
    } else if (exp.startsWith("file:")) {
      const allCookies = await browser.cookies.getAll(
        withAllPartitions(
          withAnyFirstPartyDomain({
            storeId: toRawStoreId(expression.storeId),
          })
        )
      );
      const regExp = new RegExp(exp.slice(7)); // take out file://
      foundCookies = allCookies.filter(
        (cookie) => cookie.domain === "" && regExp.test(cookie.path)
      );
    } else {
      let cidrEXP: [ipaddr.IPv4 | ipaddr.IPv6, number];
      let allCookies;
      try {
        // Check if expression was a CIDR Notation
        cidrEXP = ipaddr.parseCIDR(exp);
        allCookies = await browser.cookies.getAll(
          withAllPartitions(
            withAnyFirstPartyDomain({
              storeId: toRawStoreId(expression.storeId),
            })
          )
        );
      } catch {
        // Not valid CIDR.  Proceed with default fetch.  Also applies to IP Addresses with no CIDR.
        foundCookies = await browser.cookies.getAll(
          withAllPartitions(
            withAnyFirstPartyDomain({
              domain: `${trimDotAndStar(exp)}${exp.endsWith(".") ? "." : ""}`,
              storeId: toRawStoreId(expression.storeId),
            })
          )
        );
      }
      if (allCookies) {
        foundCookies = allCookies.filter((cookie) => {
          try {
            // eslint-disable-next-line @typescript-eslint/ban-ts-comment
            // @ts-ignore Union types of IPv4 and IPv6 not compatible.
            return ipaddr.parse(cookie.domain).match(cidrEXP);
          } catch {
            // Cookie domain is not an IP Address
            return false;
          }
        });
      }
    }
    // Leave out cookies partitioned under a site no rule keeps: cleanup
    // would not keep them, so picking their names would do nothing.
    const state = store.getState();
    setCookies(
      foundCookies.filter((cookie) =>
        isPartitionKept(state, prepareCookie(cookie), false)
      )
    );
  };

  React.useEffect(() => {
    if (coerceBoolean(expression.cleanAllCookies)) {
      getAllCookies();
    }
    // Runs on mount only, mirroring the previous componentDidMount.
    // eslint-disable-next-line @eslint-react/exhaustive-deps
  }, []);

  /**
   * The rule's saved cookie names and patterns (#539), plus the names of
   * the site's current cookies. A pattern row says which current cookies
   * it covers; a cookie a pattern covers shows as kept by it.
   */
  const createCookieList = (
    cookieList: browser.cookies.Cookie[],
    exp: Expression
  ) => {
    const originalCookieNames = exp.cookieNames || [];
    const patterns = originalCookieNames
      .filter(isCookieNamePattern)
      .sort((a, b) => a.localeCompare(b));
    const exactEntries = new Set(
      originalCookieNames.filter((entry) => !isCookieNamePattern(entry))
    );
    const currentNames = Array.from(
      new Set(cookieList.map((cookie) => cookie.name))
    );
    const cookieNames = Array.from(
      new Set([
        ...Array.from(
          exactEntries,
          (entry) => literalCookieName(entry) ?? entry
        ),
        ...currentNames,
      ])
    ).sort((a, b) => a.localeCompare(b));
    const without = (entry: string) =>
      originalCookieNames.filter((cookieName) => cookieName !== entry);

    const patternRows = patterns.map((pattern) => {
      const key = `pattern-${exp.id}-${pattern}`;
      const covered = currentNames
        .filter((name) => cookieNameMatches(pattern, name))
        .sort((a, b) => a.localeCompare(b));
      return (
        <div className="ms-5" key={key}>
          <OptionCheckbox
            id={key}
            checked={true}
            label={pattern}
            hint={
              covered.length > 0
                ? browser.i18n.getMessage("cookieNamePatternCoversText", [
                    covered.join(", "),
                  ])
                : browser.i18n.getMessage("cookieNamePatternCoversNoneText")
            }
            onToggle={() => {
              dispatch(
                updateExpressionUI({ ...exp, cookieNames: without(pattern) })
              );
            }}
          />
        </div>
      );
    });

    const nameRows = cookieNames.map((name) => {
      // A `*` in a real cookie name is escaped, so ticking that cookie
      // keeps only it rather than turning its name into a pattern (#539).
      const entry = escapeCookieName(name);
      const checked = exactEntries.has(entry);
      const coveringPattern = checked
        ? undefined
        : patterns.find((pattern) => cookieNameMatches(pattern, name));
      const key = `${checked}-${exp.id}-${name}`;
      return (
        <div className="ms-5" key={key}>
          <OptionCheckbox
            id={key}
            checked={checked || coveringPattern !== undefined}
            disabled={coveringPattern !== undefined}
            label={name}
            hint={
              coveringPattern !== undefined
                ? browser.i18n.getMessage("cookieNameKeptByPatternText", [
                    coveringPattern,
                  ])
                : undefined
            }
            onToggle={() => {
              dispatch(
                updateExpressionUI({
                  ...exp,
                  cookieNames: checked
                    ? without(entry)
                    : [...originalCookieNames, entry],
                })
              );
            }}
          />
        </div>
      );
    });
    return [...patternRows, ...nameRows];
  };

  /** Adds a typed cookie name or pattern (`auth_*`) to the rule. */
  const addCookieName = () => {
    const entry = newCookieName.trim();
    const existing = expression.cookieNames || [];
    if (entry === "") return;
    if (!existing.includes(entry)) {
      dispatch(
        updateExpressionUI({
          ...expression,
          cookieNames: [...existing, entry],
        })
      );
    }
    setNewCookieName("");
  };

  const addCookieNameForm = () => {
    const inputId = `${expression.id}-addCookieName`;
    const label = browser.i18n.getMessage("cookieNameAddLabel");
    return (
      <form
        className="join my-1 ms-5 flex"
        onSubmit={(e) => {
          e.preventDefault();
          addCookieName();
        }}
      >
        <input
          id={inputId}
          className="input join-item w-full min-w-0 input-sm"
          type="text"
          value={newCookieName}
          onChange={(e) => setNewCookieName(e.target.value)}
          placeholder={browser.i18n.getMessage("cookieNameAddPlaceholder")}
          aria-label={label}
          title={label}
          autoComplete="off"
          spellCheck={false}
        />
        <button
          type="submit"
          className="btn join-item btn-sm"
          disabled={newCookieName.trim() === ""}
        >
          {browser.i18n.getMessage("cookieNameAddButton")}
        </button>
      </form>
    );
  };

  const toggleCleanAllCookies = (checked: boolean) => {
    if (!coerceBoolean(expression.cleanAllCookies)) {
      getAllCookies();
    }
    dispatch(
      updateExpressionUI({
        ...expression,
        cleanAllCookies: checked,
      })
    );
  };

  const toggleCleanSiteData = (key: SiteDataType, canClean: boolean) => {
    // Build a new array instead of mutating the incoming expression's
    // cleanSiteData prop (issue #95).
    const existingCleanSiteData: SiteDataType[] =
      expression.cleanSiteData || [];
    const newCleanSiteData: SiteDataType[] = canClean
      ? [...existingCleanSiteData, key]
      : existingCleanSiteData.filter((s) => s !== key);

    dispatch(
      updateExpressionUI({
        ...expression,
        cleanSiteData: newCleanSiteData,
        cleanLocalStorage:
          expression.cleanLocalStorage === undefined ? undefined : canClean,
      })
    );
  };

  /**
   * Use for all Site Data Type except cleanAllCookies and Cookies
   * @param cleanData In Expression Type, the site data to clean (SiteDataType enum). Check Expression Type for cleanType.  Case Sensitive.
   */
  const createSiteDataCheckbox = (cleanData: SiteDataType) => {
    const cleanType = `clean${cleanData}`;
    const keyID = `${expression.id}-${cleanType}`;
    // undefined will be false to keep them.
    const checked = expression.cleanSiteData
      ? expression.cleanSiteData.includes(cleanData)
      : false;
    const localeText = ((lt: ListType) => {
      switch (lt) {
        case ListType.WHITE:
          return `keep${cleanData}Text`;
        case ListType.GREY:
          return `keep${cleanData}GreyText`;
        default:
          return "";
      }
    })(expression.listType);
    // The checkbox reads as "keep this data", so it renders CHECKED when the
    // data is NOT in cleanSiteData (mirrors the pre-#40 icon logic).
    return (
      <OptionCheckbox
        id={keyID}
        checked={!checked}
        label={browser.i18n.getMessage(localeText)}
        onToggle={() => {
          toggleCleanSiteData(cleanData, !checked);
        }}
      />
    );
  };

  /**
   * "Keep third-party cookies stored under this site" (#692). Ticked
   * unless the rule sets firstPartyOnly, so existing rules read as before.
   * Unticking it saves firstPartyOnly: true; ticking it again saves an
   * explicit false rather than dropping the field, so the choice survives
   * an import into a list whose default options turn the option off.
   */
  const createThirdPartyCheckbox = () => {
    const keepsThirdParty = expression.firstPartyOnly !== true;
    return (
      <OptionCheckbox
        id={`${expression.id}-keepThirdPartyCookies`}
        checked={keepsThirdParty}
        label={browser.i18n.getMessage(
          `keepThirdPartyCookies${
            expression.listType === ListType.GREY ? "Grey" : ""
          }Text`
        )}
        hint={browser.i18n.getMessage("keepThirdPartyCookiesHint")}
        onToggle={() =>
          dispatch(
            updateExpressionUI({
              ...expression,
              firstPartyOnly: keepsThirdParty,
            })
          )
        }
      />
    );
  };

  const keyCleanAllCookies = `${expression.id}-cleanAllCookies`;

  const dropList = coerceBoolean(expression.cleanAllCookies);
  return (
    <div>
      {!expression.expression.startsWith("file:") &&
        createSiteDataCheckbox(SiteDataType.CACHE)}
      {!expression.expression.startsWith("file:") &&
        createSiteDataCheckbox(SiteDataType.INDEXEDDB)}
      {!expression.expression.startsWith("file:") &&
        createSiteDataCheckbox(SiteDataType.LOCALSTORAGE)}
      {!expression.expression.startsWith("file:") &&
        createSiteDataCheckbox(SiteDataType.PLUGINDATA)}
      {!expression.expression.startsWith("file:") &&
        createSiteDataCheckbox(SiteDataType.SERVICEWORKERS)}
      <OptionCheckbox
        id={keyCleanAllCookies}
        checked={
          (expression.cleanAllCookies === undefined ||
            expression.cleanAllCookies) as boolean
        }
        label={browser.i18n.getMessage(
          `keepAllCookies${
            expression.listType === ListType.GREY ? "Grey" : ""
          }Text`
        )}
        onToggle={() =>
          toggleCleanAllCookies(
            !(
              expression.cleanAllCookies === undefined ||
              expression.cleanAllCookies
            )
          )
        }
      />
      {dropList && addCookieNameForm()}
      {dropList && (
        <div className="max-h-36 overflow-auto">
          {createCookieList(cookies, expression)}
        </div>
      )}
      {/* Pages opened from files are no site's partition. */}
      {!expression.expression.startsWith("file:") &&
        createThirdPartyCheckbox()}
    </div>
  );
}

export default ExpressionOptions;
