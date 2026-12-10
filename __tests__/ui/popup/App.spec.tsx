/**
 * @jest-environment jsdom
 */
import * as React from "react";
import { fireEvent, render, waitFor } from "@testing-library/react";
import { Provider } from "react-redux";
import { createStore } from "redux";
import { initialState } from "@/redux/state";
import { BACKGROUND_STARTED, CLEAN_NOW } from "@/redux/store-bridge";
import { deleteCookiesForThisDomain } from "@/services/cleanup-service";
import { ListType, SettingID } from "@/typings/enums";
import App from "@/ui/popup/App";
import { collectSiteData } from "@/services/site-data-service";

vi.mock("@/services/cleanup-service", () => ({
  clearCookiesForThisDomain: vi.fn().mockResolvedValue(true),
  deleteCookiesForThisDomain: vi.fn().mockResolvedValue(4),
  clearLocalStorageForThisDomain: vi.fn().mockResolvedValue(true),
  clearSiteDataForThisDomain: vi.fn().mockResolvedValue(true),
}));

// The panel has its own spec; here it only needs to render harmlessly
// (the real collector would hit unmocked cookies/scripting APIs).
vi.mock("@/services/site-data-service", () => ({
  collectSiteData: vi.fn().mockResolvedValue({ available: false }),
  removeSiteCookie: vi.fn().mockResolvedValue(true),
}));

interface FakePort {
  name: string;
  onMessage: { addListener: jest.Mock };
  onDisconnect: { addListener: jest.Mock };
  postMessage: jest.Mock;
  disconnect: jest.Mock;
}

// Chrome tabs carry no cookieStoreId, so the popup falls back to the
// "default" store.
const tabFixture = {
  active: true,
  highlighted: false,
  id: 1,
  incognito: false,
  index: 0,
  pinned: false,
  url: "https://example.com/",
  windowId: 1,
};

const whiteExpression: Expression = {
  expression: "*.example.com",
  id: "exp-1",
  listType: ListType.WHITE,
  storeId: "default",
};

const settingsWith = (overrides: {
  [name: string]: boolean | number;
}): State["settings"] => {
  const next = { ...initialState.settings };
  Object.entries(overrides).forEach(([name, value]) => {
    next[name] = { name, value };
  });
  return next;
};

describe("popup App", () => {
  let fakePort: FakePort;

  const renderApp = async (stateOverrides: Partial<State> = {}) => {
    const store = createStore(() => ({ ...initialState, ...stateOverrides }));
    const dispatchSpy = jest.spyOn(store, "dispatch");
    const utils = render(
      <Provider store={store}>
        <App />
      </Provider>
    );
    // The popup body only appears once the mocked active tab resolves.
    await waitFor(() =>
      expect(document.getElementById("cadPopup")).toBeTruthy()
    );
    return { ...utils, dispatchSpy, store };
  };

  beforeEach(() => {
    global.browser.i18n.getMessage.mockImplementation(
      (key: string, subs?: string[]) =>
        subs && subs.length ? `${key}[${subs.join("|")}]` : key
    );
    global.browser.runtime.getManifest.mockReturnValue({ version: "1.0.0" });
    global.browser.tabs.query.mockResolvedValue([tabFixture]);
    global.browser.cookies.getAll.mockResolvedValue([]);
    fakePort = {
      name: "popupADCP_1",
      onMessage: { addListener: jest.fn() },
      onDisconnect: { addListener: jest.fn() },
      postMessage: jest.fn(),
      disconnect: jest.fn(),
    };
    global.browser.runtime.connect.mockReturnValue(fakePort);
  });

  it("renders a Loading placeholder until the active tab resolves", async () => {
    const { container } = render(
      <Provider store={createStore(() => initialState)}>
        <App />
      </Provider>
    );
    expect(container.textContent).toBe("Loading");
    await waitFor(() =>
      expect(document.getElementById("cadPopup")).toBeTruthy()
    );
  });

  describe("keep rules in a private window (#468)", () => {
    const note = () => document.getElementById("keepStaysSavedNote");
    const privateTab = {
      ...tabFixture,
      cookieStoreId: "firefox-private",
      incognito: true,
    };
    const sessionSaw = (normalWindowSeen: boolean) =>
      global.browser.storage.session.get.mockResolvedValue({
        normalWindowSeen,
      } as never);

    it("says the rule stays saved when no normal window was seen (never remember history)", async () => {
      global.browser.tabs.query.mockResolvedValue([privateTab]);
      sessionSaw(false);
      await renderApp();
      await waitFor(() =>
        expect(note()?.textContent).toBe("keepRuleStaysSavedText")
      );
    });

    it("says nothing in a private window once a normal window was seen", async () => {
      global.browser.tabs.query.mockResolvedValue([privateTab]);
      sessionSaw(true);
      await renderApp();
      await waitFor(() =>
        expect(global.browser.storage.session.get).toHaveBeenCalledWith({
          normalWindowSeen: false,
        })
      );
      await Promise.resolve();
      expect(note()).toBeNull();
    });

    it("says nothing in a normal window and does not read the flag", async () => {
      sessionSaw(false);
      await renderApp();
      expect(note()).toBeNull();
      expect(global.browser.storage.session.get).not.toHaveBeenCalledWith({
        normalWindowSeen: false,
      });
    });
  });

  it("renders without console errors", async () => {
    await renderApp();
    expect(console.error).not.toHaveBeenCalled();
  });

  it("renders the name bar with the full name and Share menu, no version", async () => {
    const { getByText } = await renderApp();
    const byId = (id: string) => document.getElementById(id) as HTMLElement;
    expect(byId("CADTitle").textContent).toBe("extensionName");
    expect(document.getElementById("CADVersion")).toBeNull();
    expect(getByText("shareText")).toBeTruthy();
  });

  it("shows the off hero while auto-delete is disabled", async () => {
    const { getByText } = await renderApp();
    expect(getByText("popupHeroOffText")).toBeTruthy();
    expect(getByText("popupHeroOffSubText")).toBeTruthy();
  });

  it("shows the resting hero and cleaned badge when auto-delete is on", async () => {
    const { getByText } = await renderApp({
      settings: settingsWith({ [SettingID.ACTIVE_MODE]: true }),
    });
    expect(getByText("popupHeroOnText")).toBeTruthy();
    expect(getByText("popupHeroForgetText")).toBeTruthy();
    expect(getByText("siteWillBeCleanedText")).toBeTruthy();
    expect(getByText("siteCleanDelayText[15]")).toBeTruthy();
  });

  it("shows the kept hero and badge when a permanent keep rule matches", async () => {
    const { getByText } = await renderApp({
      lists: { default: [whiteExpression] },
      settings: settingsWith({ [SettingID.ACTIVE_MODE]: true }),
    });
    expect(getByText("popupHeroKeepingText")).toBeTruthy();
    expect(getByText("popupHeroKeepListText[example.com]")).toBeTruthy();
    expect(getByText("siteKeptText")).toBeTruthy();
    expect(getByText("siteKeptStatusText")).toBeTruthy();
  });

  it("uses the session wording when only a greylist rule matches", async () => {
    const { getByText } = await renderApp({
      lists: {
        default: [{ ...whiteExpression, listType: ListType.GREY }],
      },
      settings: settingsWith({ [SettingID.ACTIVE_MODE]: true }),
    });
    expect(getByText("popupHeroKeepSessionListText[example.com]")).toBeTruthy();
    expect(getByText("siteKeptSessionStatusText")).toBeTruthy();
  });

  it("sizes the text from the default sizePopup setting at the fixed width", async () => {
    await renderApp();
    expect(document.documentElement.style.fontSize).toBe("16px");
    expect(document.documentElement.style.minWidth).toBe("430px");
  });

  it("scales only the text, not the width, with a larger sizePopup setting", async () => {
    await renderApp({
      settings: settingsWith({ [SettingID.SIZE_POPUP]: 20 }),
    });
    expect(document.documentElement.style.fontSize).toBe("20px");
    expect(document.documentElement.style.minWidth).toBe("430px");
  });

  it("opens a long-lived port named after the hostname and store", async () => {
    await renderApp();
    // The port is connected in an effect; on a slow runner it may not have
    // fired yet when this test resumes.
    await waitFor(() =>
      expect(global.browser.runtime.connect).toHaveBeenCalledTimes(1)
    );
    expect(global.browser.runtime.connect).toHaveBeenCalledWith({
      name: "popupADCP_example.com,default",
    });
    expect(fakePort.onMessage.addListener).toHaveBeenCalledTimes(1);
    expect(fakePort.onDisconnect.addListener).toHaveBeenCalledTimes(1);
  });

  it("disconnects the port when the popup unmounts", async () => {
    const { unmount } = await renderApp();
    // Unmount cleanup only disconnects a port that exists — wait for the
    // connect effect before pulling the plug.
    await waitFor(() =>
      expect(global.browser.runtime.connect).toHaveBeenCalledTimes(1)
    );
    expect(fakePort.disconnect).not.toHaveBeenCalled();
    unmount();
    expect(fakePort.disconnect).toHaveBeenCalledTimes(1);
  });

  describe("after the background stops (#667)", () => {
    const makePort = (): FakePort => ({
      name: "popupADCP_1",
      onMessage: { addListener: jest.fn() },
      onDisconnect: { addListener: jest.fn() },
      postMessage: jest.fn(),
      disconnect: jest.fn(),
    });

    /** Every port the popup opens, in order, each a fresh fake. */
    const trackPorts = (): FakePort[] => {
      const ports: FakePort[] = [];
      global.browser.runtime.connect.mockImplementation(() => {
        const port = makePort();
        ports.push(port);
        return port;
      });
      return ports;
    };

    const disconnectFromBackground = (port: FakePort) =>
      (
        port.onDisconnect.addListener.mock.calls[0][0] as (p: {
          error?: unknown;
        }) => void
      )({});

    const startListeners = () =>
      global.browser.runtime.onMessage.addListener.mock.calls.map(
        (call) => call[0] as (msg: unknown) => unknown
      );

    /** A background start announcing itself to the open popup. */
    const announceStart = () =>
      startListeners().forEach((listener) =>
        listener({ type: BACKGROUND_STARTED })
      );

    it("does not reconnect when the background closes the port", async () => {
      const ports = trackPorts();
      await renderApp();
      await waitFor(() => expect(ports).toHaveLength(1));
      // MV3: the background idled out, which closes the port. Opening a new
      // one now would start a new background at once.
      // The timer spy lives only around the call it observes: Testing
      // Library's waitFor treats a mocked setTimeout as fake timers.
      const setTimeoutSpy = jest.spyOn(globalThis, "setTimeout");
      try {
        disconnectFromBackground(ports[0]);
        expect(
          setTimeoutSpy.mock.calls.some(([, delay]) => delay === 250)
        ).toBe(false);
      } finally {
        setTimeoutSpy.mockRestore();
      }
      await new Promise((resolve) => setTimeout(resolve, 400));
      expect(global.browser.runtime.connect).toHaveBeenCalledTimes(1);
    });

    it("reconnects when a background start announces itself, and recounts on the new port's first message", async () => {
      const ports = trackPorts();
      await renderApp();
      await waitFor(() => expect(ports).toHaveLength(1));
      disconnectFromBackground(ports[0]);

      announceStart();
      await waitFor(() => expect(ports).toHaveLength(2));
      expect(global.browser.runtime.connect).toHaveBeenLastCalledWith({
        name: "popupADCP_example.com,default",
      });

      // The background posts { cookieUpdated: true } on every connection.
      global.browser.cookies.getAll.mockResolvedValue([
        { name: "a" },
        { name: "b" },
      ]);
      await waitFor(() =>
        expect(ports[1].onMessage.addListener).toHaveBeenCalled()
      );
      (
        ports[1].onMessage.addListener.mock.calls[0][0] as (
          m: CookieCountMsg
        ) => void
      )({ cookieUpdated: true });
      await waitFor(() =>
        expect(
          (document.getElementById("siteCookieCount") as HTMLElement)
            .textContent
        ).toBe("2")
      );
    });

    it("replaces a port that is still open when a start is announced", async () => {
      // That port may belong to the background that just stopped.
      const ports = trackPorts();
      await renderApp();
      await waitFor(() => expect(ports).toHaveLength(1));
      announceStart();
      await waitFor(() => expect(ports).toHaveLength(2));
      expect(ports[0].disconnect).toHaveBeenCalledTimes(1);
    });

    it("keeps the replacement port when the replaced one reports its disconnect late", async () => {
      const ports = trackPorts();
      const { unmount } = await renderApp();
      await waitFor(() => expect(ports).toHaveLength(1));
      announceStart();
      await waitFor(() => expect(ports).toHaveLength(2));
      disconnectFromBackground(ports[0]);
      // The popup still holds ports[1], so unmounting closes it.
      unmount();
      expect(ports[1].disconnect).toHaveBeenCalledTimes(1);
    });

    it("ignores other runtime messages", async () => {
      const ports = trackPorts();
      await renderApp();
      await waitFor(() => expect(ports).toHaveLength(1));
      const replies = startListeners().map((listener) =>
        listener({ type: "@@STORE_DISPATCH", action: { type: "RESET_ALL" } })
      );
      expect(replies).toEqual([undefined]);
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(ports).toHaveLength(1);
    });

    it("stops listening for start announcements when the popup unmounts", async () => {
      const ports = trackPorts();
      const { unmount } = await renderApp();
      await waitFor(() => expect(ports).toHaveLength(1));
      const [listener] = startListeners();
      disconnectFromBackground(ports[0]);
      unmount();
      expect(
        global.browser.runtime.onMessage.removeListener
      ).toHaveBeenCalledWith(listener);
      // Nothing is left to open another port.
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(global.browser.runtime.connect).toHaveBeenCalledTimes(1);
    });
  });

  describe("the auto-delete switch (#555)", () => {
    const switchEl = () =>
      document.getElementById("activeModeSwitch") as HTMLInputElement;

    it("pausing for an hour sends the resume time, then turns cleaning off", async () => {
      jest.useFakeTimers({ toFake: ["Date"] });
      jest.setSystemTime(1_000_000);
      const { dispatchSpy, getByText } = await renderApp({
        settings: settingsWith({ [SettingID.ACTIVE_MODE]: true }),
      });
      fireEvent.click(switchEl());
      fireEvent.click(getByText("popupPauseHourText"));
      expect(dispatchSpy.mock.calls.map((c) => c[0])).toEqual([
        {
          payload: {
            name: SettingID.RESUME_ACTIVE_MODE,
            value: 1_000_000 + 60 * 60 * 1000,
          },
          type: "UPDATE_SETTING",
        },
        {
          payload: { name: SettingID.ACTIVE_MODE, value: false },
          type: "UPDATE_SETTING",
        },
      ]);
      jest.useRealTimers();
    });

    it("turns cleaning on in one click while it is off", async () => {
      const { dispatchSpy } = await renderApp();
      fireEvent.click(switchEl());
      expect(dispatchSpy).toHaveBeenCalledWith({
        payload: { name: SettingID.ACTIVE_MODE, value: true },
        type: "UPDATE_SETTING",
      });
    });

    it("shows when an until-restart pause ends", async () => {
      const { getByText } = await renderApp({
        settings: settingsWith({ [SettingID.RESUME_ACTIVE_MODE]: -1 }),
      });
      expect(getByText("popupHeroResumesOnRestartText")).toBeTruthy();
    });
  });

  it("whitelists the wildcarded main domain from the primary keep action", async () => {
    const { dispatchSpy, getByText } = await renderApp();
    expect(getByText("keepCookiesCaptionText[example.com]")).toBeTruthy();
    fireEvent.click(getByText("keepCookiesButtonText"));
    expect(dispatchSpy).toHaveBeenCalledWith({
      payload: {
        expression: "*.example.com",
        listType: ListType.WHITE,
        storeId: "default",
      },
      type: "ADD_EXPRESSION",
    });
  });

  it("greylists the wildcarded main domain from the session action", async () => {
    const { dispatchSpy, getByText } = await renderApp();
    fireEvent.click(getByText("keepUntilCloseButtonText"));
    expect(dispatchSpy).toHaveBeenCalledWith({
      payload: {
        expression: "*.example.com",
        listType: ListType.GREY,
        storeId: "default",
      },
      type: "ADD_EXPRESSION",
    });
  });

  // Issue #478: an incognito Chrome tab has no cookieStoreId either; its
  // keeps belong in the Private list, where cleanup checks its cookies.
  it("files a keep from an incognito Chrome tab under the private list", async () => {
    global.browser.tabs.query.mockResolvedValue([
      { ...tabFixture, incognito: true },
    ]);
    global.browser.storage.session.get.mockResolvedValue({
      normalWindowSeen: true,
    } as never);
    const { dispatchSpy, getByText } = await renderApp();
    fireEvent.click(getByText("keepCookiesButtonText"));
    expect(dispatchSpy).toHaveBeenCalledWith({
      payload: {
        expression: "*.example.com",
        listType: ListType.WHITE,
        storeId: "private",
      },
      type: "ADD_EXPRESSION",
    });
  });

  it("shows an incognito Chrome tab's private-list rule, not the default list's", async () => {
    global.browser.tabs.query.mockResolvedValue([
      { ...tabFixture, incognito: true },
    ]);
    global.browser.storage.session.get.mockResolvedValue({
      normalWindowSeen: true,
    } as never);
    const { getByText } = await renderApp({
      lists: { private: [{ ...whiteExpression, storeId: "private" }] },
      settings: settingsWith({ [SettingID.ACTIVE_MODE]: true }),
    });
    expect(getByText("siteKeptText")).toBeTruthy();
  });

  it("replaces the keep actions with a remove action when a rule matches", async () => {
    const { dispatchSpy, getByText, queryByText } = await renderApp({
      lists: { default: [whiteExpression] },
    });
    expect(queryByText("keepCookiesButtonText")).toBeNull();
    expect(queryByText("keepUntilCloseButtonText")).toBeNull();
    fireEvent.click(getByText("stopKeepingButtonText"));
    expect(dispatchSpy).toHaveBeenCalledWith({
      payload: whiteExpression,
      type: "REMOVE_EXPRESSION",
    });
  });

  describe("the Clean now result line (#700)", () => {
    const cleanNowCalls = () =>
      (global.browser.runtime.sendMessage as jest.Mock).mock.calls.filter(
        ([msg]) => msg?.type === CLEAN_NOW
      );
    const lineText = () =>
      document.getElementById("cleanResultText")?.textContent;

    it("asks the background to clean this tab's site and flashes the block", async () => {
      global.browser.runtime.sendMessage.mockResolvedValue({
        cookies: 0,
        sites: 0,
        siteSkipped: false,
      });
      const { getByText } = await renderApp();
      fireEvent.click(getByText("cleanNowText"));
      expect(cleanNowCalls()).toEqual([
        [
          {
            options: {
              greyCleanup: false,
              ignoreOpenTabs: false,
              site: { mainDomain: "example.com", storeId: "0" },
            },
            type: CLEAN_NOW,
          },
        ],
      ]);
      const actions = document.getElementById("popupActions") as HTMLElement;
      expect(actions.classList.contains("successAnimated")).toBe(true);
      await waitFor(() =>
        expect(lineText()).toBe("cleanResultNothingToDeleteText")
      );
    });

    it("offers to delete the skipped site, then says what that deleted", async () => {
      global.browser.runtime.sendMessage.mockResolvedValue({
        cookies: 12,
        sites: 3,
        siteSkipped: true,
      });
      const { getByText } = await renderApp();
      fireEvent.click(getByText("cleanNowText"));
      await waitFor(() =>
        expect(lineText()).toBe(
          "cleanResultDeletedSkippedText[12|3|example.com]"
        )
      );
      const button = document.getElementById(
        "cleanResultDeleteSite"
      ) as HTMLElement;
      expect(button.textContent).toBe("deleteSiteCookiesText");
      fireEvent.click(button);
      await waitFor(() =>
        expect(lineText()).toBe("cleanResultSiteDeletedText[4|example.com]")
      );
      expect(deleteCookiesForThisDomain).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ url: "https://example.com/" })
      );
      expect(document.getElementById("cleanResultDeleteSite")).toBeNull();
    });

    it("shows no line when the background gives no answer", async () => {
      global.browser.runtime.sendMessage.mockRejectedValue(
        new Error("Receiving end does not exist")
      );
      const { getByText } = await renderApp();
      fireEvent.click(getByText("cleanNowText"));
      await waitFor(() => expect(cleanNowCalls()).toHaveLength(1));
      expect(document.getElementById("cleanResult")?.textContent).toBe("");
    });
  });

  describe("single-cookie delete in the site-data panel (#592)", () => {
    const withOneCookie = {
      available: true,
      hostname: "example.com",
      cookies: [
        {
          name: "sid",
          sizeBytes: 3,
          session: true,
          secure: true,
          httpOnly: true,
          domain: "example.com",
          path: "/",
          hostOnly: true,
          storeId: "0",
        },
      ],
      page: null,
    } as SiteDataInventory;

    afterEach(() => {
      vi.mocked(collectSiteData).mockResolvedValue({ available: false });
    });

    it("is offered in advanced mode", async () => {
      vi.mocked(collectSiteData).mockResolvedValue(withOneCookie);
      await renderApp({
        settings: settingsWith({ [SettingID.POPUP_ADVANCED]: true }),
      });
      await waitFor(() =>
        expect(document.querySelector("#cookieList button")).toBeTruthy()
      );
    });

    it("is not offered otherwise", async () => {
      vi.mocked(collectSiteData).mockResolvedValue(withOneCookie);
      await renderApp();
      await waitFor(() =>
        expect(document.querySelector("#cookieList li")).toBeTruthy()
      );
      expect(document.querySelector("#cookieList button")).toBeNull();
    });
  });

  it("hides every advanced control by default", async () => {
    await renderApp();
    expect(document.getElementById("advancedControls")).toBeNull();
    expect(document.getElementById("moreCleaningOptions")).toBeNull();
  });

  it("reveals the rule line, expression rows and clean menu when the setting is on", async () => {
    const { getAllByText, getByText, dispatchSpy } = await renderApp({
      settings: settingsWith({ [SettingID.POPUP_ADVANCED]: true }),
    });
    expect(document.getElementById("advancedControls")).toBeTruthy();
    expect(getByText("noRuleMatchText")).toBeTruthy();

    // example.com resolves to two addable expressions, in
    // [Keep this session] [Keep] order.
    const sessionButtons = getAllByText("keepSessionButtonText");
    const keepButtons = getAllByText("keepButtonText");
    expect(sessionButtons).toHaveLength(2);
    expect(keepButtons).toHaveLength(2);
    const row = sessionButtons[0].parentElement as HTMLElement;
    const rowButtons = Array.from(row.querySelectorAll("button")).map(
      (b) => b.textContent
    );
    expect(rowButtons).toEqual(["keepSessionButtonText", "keepButtonText"]);

    fireEvent.click(sessionButtons[0]);
    expect(dispatchSpy).toHaveBeenCalledWith({
      payload: {
        expression: "example.com",
        listType: ListType.GREY,
        storeId: "default",
      },
      type: "ADD_EXPRESSION",
    });

    global.browser.runtime.sendMessage.mockResolvedValue({
      cookies: 0,
      sites: 0,
      siteSkipped: false,
    });
    fireEvent.click(getByText("cleanIncludeOpenTabsText"));
    // Including open tabs, no site is named: none can be skipped (#700).
    expect(global.browser.runtime.sendMessage).toHaveBeenCalledWith({
      options: { greyCleanup: false, ignoreOpenTabs: true, site: undefined },
      type: CLEAN_NOW,
    });
    await waitFor(() =>
      expect(document.getElementById("cleanResultText")?.textContent).toBe(
        "cleanResultNothingLeftText"
      )
    );
  });

  it("names the matched rule in the advanced rule line", async () => {
    const { getByText } = await renderApp({
      lists: { default: [whiteExpression] },
      settings: settingsWith({ [SettingID.POPUP_ADVANCED]: true }),
    });
    expect(getByText("matchedRuleText[*.example.com]")).toBeTruthy();
  });

  it("offers three addable expressions on subdomains in advanced mode", async () => {
    global.browser.tabs.query.mockResolvedValue([
      { ...tabFixture, url: "https://sub.example.com/" },
    ]);
    const { getAllByText } = await renderApp({
      settings: settingsWith({ [SettingID.POPUP_ADVANCED]: true }),
    });
    expect(getAllByText("keepButtonText")).toHaveLength(3);
  });

  it("summarizes the last clean in the footer and opens settings from More controls", async () => {
    const closeSpy = jest.spyOn(window, "close").mockImplementation(() => {});
    const { getByText } = await renderApp({
      activityLog: [
        {
          dateTime: new Date(2026, 6, 6, 14, 32).toString(),
          recentlyCleaned: 2,
          siteDataCleaned: false,
          storeIds: { default: [{}, {}] as CleanReasonObject[] },
        } as ActivityLog,
      ],
    });
    expect(document.getElementById("lastCleanSummary")?.textContent).toContain(
      "lastCleanSummaryText[2|"
    );
    fireEvent.click(getByText("moreControlsText"));
    expect(global.browser.tabs.create).toHaveBeenCalledWith({
      index: 1,
      url: "/settings/settings.html#tabSettings",
    });
    expect(closeSpy).toHaveBeenCalled();
    closeSpy.mockRestore();
  });

  it("recounts the cookies when the port reports a cookie update", async () => {
    await renderApp();
    // The port is connected in an effect; on a slow runner it may not have
    // registered its listener yet when this test resumes.
    await waitFor(() =>
      expect(fakePort.onMessage.addListener).toHaveBeenCalled()
    );
    const listener = fakePort.onMessage.addListener.mock.calls[0][0] as (
      m: CookieCountMsg
    ) => void;
    global.browser.cookies.getAll.mockResolvedValue([
      { name: "session-cookie" },
      // The ADCP marker cookie is excluded from the visible count.
      { name: "ADCPBrowsingDataCleanup" },
    ]);
    listener({ cookieUpdated: true });
    await waitFor(() => {
      expect(
        (document.getElementById("siteCookieCount") as HTMLElement).textContent
      ).toBe("1");
    });
    expect(global.browser.cookies.getAll).toHaveBeenCalledWith(
      expect.objectContaining({ domain: "example.com" })
    );
  });
});
