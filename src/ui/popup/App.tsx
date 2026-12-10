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
import * as React from "react";
import { useDispatch, useSelector, useStore } from "react-redux";
import { updateSetting } from "@/redux/actions";
import { onBackgroundStarted } from "@/redux/ui-store-bridge";
import ContextualIdentityEvents from "@/services/contextual-identity-events";
import PrivateWindowEvents from "@/services/private-window-events";
import { browserCapabilities } from "@/services/browser-capabilities";
import { keepTargetFor } from "@/services/keep-target";
import { deleteCookiesForThisDomain } from "@/services/cleanup-service";
import {
  ADCPCOOKIENAME,
  effectiveListKey,
  extractMainDomain,
  getAllCookiesForDomain,
  getHostname,
  getMatchedExpressions,
  parseCookieStoreId,
  tabCookieStoreId,
} from "@/services/libs";
import {
  getResumeAt,
  pauseSettings,
  type PauseLength,
} from "@/services/pause-service";
import { ListType, SettingID } from "@/typings/enums";
import AdvancedControls from "./components/AdvancedControls";
import CleanResultLine from "./components/CleanResultLine";
import KeepActions from "./components/KeepActions";
import MoreCleaningOptions from "./components/MoreCleaningOptions";
import HostPermissionsBanner from "@/ui/common-components/HostPermissionsBanner";
import PopupFooter from "./components/PopupFooter";
import PopupHero from "./components/PopupHero";
import ShareMenu from "./components/ShareMenu";
import SiteCard from "./components/SiteCard";
import SiteDataPanel from "./components/SiteDataPanel";
import { requestCleanup, type CleanResult } from "./clean-result";
import { animateFlash, popupMinWidth } from "./popup-lib";

/**
 * The 05d-design popup: name bar with Share, state hero, site card, keep
 * actions — and, behind the "Show advanced controls in the popup" setting,
 * the matched-rule line, exact-expression rows, and the scoped clean menu.
 */
const App: React.FunctionComponent = () => {
  // Only the slices rendered here are selected; event handlers read the
  // full state fresh from the store at event time.
  const settings = useSelector((s: State) => s.settings);
  const lists = useSelector((s: State) => s.lists);
  const store = useStore();
  const dispatch = useDispatch<any>();

  const [cookieCount, setCookieCount] = React.useState(0);
  const [tab, setTab] = React.useState<browser.tabs.Tab | undefined>(undefined);
  const [storeId, setStoreId] = React.useState("default");
  const [containerName, setContainerName] = React.useState<string | undefined>(
    undefined
  );
  // A private window while the background has seen no normal window this
  // session: Firefox never remembers history, so keep rules made here stay
  // saved instead of being erased with the private session (#468). Never on
  // Firefox for Android: without windows the list is erased when the last
  // private tab closes (#537), and no session there shows a normal window.
  const [keepStaysSaved, setKeepStaysSaved] = React.useState(false);
  // Bumped after an external port disconnect so the port effect re-runs and
  // reconnects. Since #667 it is bumped when a starting background announces
  // itself, not when the port closes: reconnecting then started a new
  // background every time the browser stopped an idle one.
  const [reconnectAttempt, setReconnectAttempt] = React.useState(0);
  // Bumped on every cookie-count ping; tells the site-data panel to
  // re-collect (every clean sets the marker cookie, so cleans ping too).
  const [dataVersion, setDataVersion] = React.useState(0);
  // What the last clean action deleted, for the line under the buttons
  // (#700). Kept until the popup closes or another clean replaces it.
  const [cleanResult, setCleanResult] = React.useState<CleanResult | null>(
    null
  );

  const portRef = React.useRef<browser.runtime.Port | null>(null);

  // Keep the latest tab readable from the long-lived port listeners without
  // having to re-create the port on every render.
  const tabRef = React.useRef(tab);
  React.useEffect(() => {
    tabRef.current = tab;
  });

  const setPopupCookieCount = React.useCallback(async () => {
    const currentTab = tabRef.current;
    if (!currentTab || !currentTab.url) return;
    const cookies = await getAllCookiesForDomain(
      store.getState() as State,
      currentTab
    );

    setCookieCount(
      cookies
        ? cookies.length -
            cookies.filter((cookie) => cookie.name === ADCPCOOKIENAME).length
        : 0
    );
    setDataVersion((version) => version + 1);
  }, [store]);

  // Mount: size the popup from settings, then resolve the active tab.
  React.useEffect(() => {
    document.documentElement.style.fontSize = `${
      (settings[SettingID.SIZE_POPUP].value as number) || 16
    }px`;
    // Chrome requires min width otherwise the layout is messed up.
    // Fixed at the 05d mockup's 430px frame; the font-size setting scales
    // the text only (the old formula grew the popup to 640px by default).
    // Never wider than the screen: Firefox for Android opens the popup as
    // a full-width page, and a phone is often narrower than 430px (#534).
    document.documentElement.style.minWidth = `${popupMinWidth(
      window.screen?.width
    )}px`;
    browser.tabs
      .query({
        active: true,
        currentWindow: true,
      })
      .then((tabs) => {
        // Chrome tabs carry no cookieStoreId: the incognito flag picks the
        // Private list, where cleanup checks incognito cookies (#478).
        setStoreId(parseCookieStoreId(tabCookieStoreId(tabs[0])));
        setTab(tabs[0]);
        if (tabs[0].incognito && PrivateWindowEvents.isSupported()) {
          PrivateWindowEvents.readNormalWindowSeen().then((seen) =>
            setKeepStaysSaved(!seen)
          );
        }
        // Container name for the site card, from the background's
        // session-persisted cache (no live query needed in the popup).
        const rawStoreId = tabs[0].cookieStoreId;
        if (
          browserCapabilities.supportsContextualIdentities &&
          rawStoreId?.startsWith("firefox-container-") &&
          browser.storage.session
        ) {
          const key = ContextualIdentityEvents.SESSION_KEY;
          browser.storage.session
            .get({ [key]: {} })
            .then((data) => {
              const cache = data[key] as Record<string, { name?: string }>;
              setContainerName(cache?.[rawStoreId]?.name);
            })
            .catch(() => undefined);
        }
      });
    // The class component read these settings once in componentDidMount, so
    // this effect intentionally runs on mount only.
    // eslint-disable-next-line @eslint-react/exhaustive-deps
  }, []);

  // The long-lived cookie-count port; waits until the active tab is known
  // and disconnects on unmount.
  React.useEffect(() => {
    if (!tab) return;
    const hostname = getHostname(tab.url);
    if (!hostname) return;
    if (portRef.current) return;
    // Mirrors the class component's isUnmounting flag: flipped once this
    // effect instance is cleaned up (unmount or re-run).
    let cancelled = false;
    // Pending reconnect, if any; cleared on cleanup so an unmounted popup
    // leaves no timer behind. There is no such timer since #667: the port
    // no longer reconnects on a timer after it closes (see onDisconnect).
    const newPort = browser.runtime.connect({
      name: `popupADCP_${hostname},${storeId.replace(",", "-")}`,
    });
    portRef.current = newPort;
    newPort.onMessage.addListener((m) => {
      const msg = m as CookieCountMsg;
      if (msg.cookieUpdated !== undefined && msg.cookieUpdated) {
        setPopupCookieCount();
      }
    });
    newPort.onDisconnect.addListener((p) => {
      if (p.error) {
        // eslint-disable-next-line no-console
        console.error(
          `Disconnected due to an error: ${browser.runtime.lastError}`
        );
      }
      // A port this effect instance already closed must not clear the ref
      // of the port that replaced it.
      if (cancelled) return;
      portRef.current = null;
      // MV3: the background service worker may have idled out, which
      // closes the port. Bump reconnectAttempt to reconnect (the effect
      // re-runs and recreates the port), which also wakes the worker.
      // Since #667 the bump waits for the next background start (the
      // effect below) instead of following the disconnect. A cookie change
      // wakes the background, which then announces itself, and the new
      // port's first message recounts.
    });
    return () => {
      cancelled = true;
      if (portRef.current) {
        portRef.current.disconnect();
        portRef.current = null;
      }
    };
  }, [tab, storeId, reconnectAttempt, setPopupCookieCount]);

  // Reconnects the cookie-count port when a background start announces
  // itself (#667), even if a port is open: that one may belong to the
  // background that just stopped.
  React.useEffect(
    () =>
      onBackgroundStarted(() => setReconnectAttempt((attempt) => attempt + 1)),
    []
  );

  if (!tab) {
    return "Loading";
  }

  // Shared with the keyboard shortcuts (#588), which add the same rule.
  const { addableHostnames, domain, hostname, keepExpression } = keepTargetFor(
    tab.url
  );

  // Keep/Clean and the hero/badge all work against the list that GOVERNS
  // this tab's store: container tabs use their own list only while the
  // contextualIdentities setting is on, otherwise the default list.
  const governingStoreId = effectiveListKey(store.getState() as State, storeId);
  // Prefer a permanent keep rule for the hero/badge when several match.
  const matchedExpressions = getMatchedExpressions(
    lists,
    governingStoreId,
    hostname
  );
  const matched =
    matchedExpressions.find((e) => e.listType === ListType.WHITE) ??
    matchedExpressions[0];

  const activeMode = Boolean(settings[SettingID.ACTIVE_MODE].value);
  const resumeAt = getResumeAt({ settings } as State);
  const advanced = Boolean(settings[SettingID.POPUP_ADVANCED]?.value);
  const cleanDelay = (settings[SettingID.CLEAN_DELAY].value as number) || 15;

  // Clean now names this tab's site, so the background can say whether it
  // skipped it only because it is open here (#700).
  const runCleanup = async (ignoreOpenTabs: boolean) => {
    const summary = await requestCleanup(
      ignoreOpenTabs,
      ignoreOpenTabs
        ? undefined
        : {
            mainDomain: extractMainDomain(hostname),
            storeId: tabCookieStoreId(tab),
          }
    );
    setCleanResult(
      summary && {
        kind: ignoreOpenTabs ? "cleanIncludingOpenTabs" : "cleanNow",
        summary,
      }
    );
  };

  // The line's "Delete this site's cookies", the same action as the one in
  // the advanced menu.
  const deleteSiteCookies = async () => {
    const cookies = await deleteCookiesForThisDomain(
      store.getState() as State,
      tab
    );
    animateFlash(document.getElementById("popupActions"), cookies > 0);
    setCleanResult({ kind: "siteDeleted", cookies });
  };

  return (
    <div className="flex flex-col" id="cadPopup">
      <header className="flex items-center gap-2 border-b border-base-300 px-4 py-2">
        <span
          className="min-w-0 flex-1 truncate text-sm font-semibold"
          id="CADTitle"
        >
          {browser.i18n.getMessage("extensionName")}
        </span>
        <ShareMenu />
      </header>
      <HostPermissionsBanner />
      <PopupHero
        activeMode={activeMode}
        domain={domain}
        matchedListType={matched?.listType as ListType | undefined}
        onPause={(length: PauseLength) =>
          pauseSettings(length).forEach((s) => dispatch(updateSetting(s)))
        }
        // Turning it on is enough: the background then forgets any pause.
        onTurnOn={() =>
          dispatch(updateSetting({ name: SettingID.ACTIVE_MODE, value: true }))
        }
        resumeAt={resumeAt}
      />
      <SiteCard
        activeMode={activeMode}
        cleanDelay={cleanDelay}
        containerName={containerName}
        cookieCount={cookieCount}
        hostname={hostname}
        matchedListType={matched?.listType as ListType | undefined}
      />
      <SiteDataPanel canDelete={advanced} dataVersion={dataVersion} tab={tab} />
      {advanced && (
        <AdvancedControls
          addableHostnames={addableHostnames}
          matched={matched}
          storeId={governingStoreId}
        />
      )}
      <KeepActions
        domain={domain}
        keepExpression={keepExpression}
        keepStaysSaved={keepStaysSaved}
        matched={matched}
        onCleanNow={() => runCleanup(false)}
        storeId={governingStoreId}
      >
        <CleanResultLine
          hostname={hostname}
          onDeleteSiteCookies={deleteSiteCookies}
          result={cleanResult}
        />
      </KeepActions>
      {advanced && (
        <MoreCleaningOptions
          hostname={hostname}
          onCleanIncludingOpenTabs={() => runCleanup(true)}
          tab={tab}
        />
      )}
      <PopupFooter tabIndex={tab.index} />
    </div>
  );
};

export default App;
