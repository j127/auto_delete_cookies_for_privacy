import { initialState } from "@/redux/state";
import {
  BADGE_TEXT_COLOR,
  checkIfProtected,
  paintToolbarOncePerSession,
  repaintChangedTabs,
  setGlobalBadgeTextColor,
  setGlobalIcon,
  showNumberOfCookiesInIcon,
  showNumberOfCookiesInTitle,
  TOOLBAR_PAINTED_KEY,
  TOOLBAR_SETTINGS,
} from "@/services/browser-action-service";
import { ListType, SettingID } from "@/typings/enums";

const defaultTab: browser.tabs.Tab = {
  active: true,
  cookieStoreId: "0",
  hidden: false,
  highlighted: false,
  incognito: false,
  id: 1,
  index: 0,
  isArticle: false,
  isInReaderMode: false,
  lastAccessed: 12345678,
  pinned: false,
  url: "https://domain.com",
  windowId: 1,
};

// checkIfProtected fires showNumberOfCookiesInTitle without awaiting it;
// flushing lets those floating promises settle inside the test.
const flushPromises = (): Promise<void> =>
  new Promise((resolve) => setImmediate(resolve));

const expressionFor = (listType: ListType): Expression => ({
  expression: "domain.com",
  listType,
  storeId: "default",
});

const buildState = (
  over: {
    active?: boolean;
    keepDefaultIcon?: boolean;
    lists?: StoreIdToExpressionList;
  } = {}
): State => ({
  ...initialState,
  lists: over.lists || {},
  settings: {
    ...initialState.settings,
    [SettingID.ACTIVE_MODE]: {
      name: SettingID.ACTIVE_MODE,
      value: over.active ?? true,
    },
    [SettingID.KEEP_DEFAULT_ICON]: {
      name: SettingID.KEEP_DEFAULT_ICON,
      value: over.keepDefaultIcon ?? false,
    },
  },
});

describe("BrowserActionService", () => {
  beforeAll(() => {
    global.browser.tabs.TAB_ID_NONE = -1;
  });

  beforeEach(() => {
    global.browser.runtime.getManifest.mockReturnValue({
      name: "ADCP",
      version: "1.0.0",
    });
    global.browser.action.getTitle.mockResolvedValue("");
    global.browser.action.setIcon.mockResolvedValue(undefined);
    global.browser.tabs.query.mockResolvedValue([]);
  });

  describe("showNumberOfCookiesInIcon()", () => {
    it("should show the cookie count on the tab badge", () => {
      showNumberOfCookiesInIcon(defaultTab, 5);
      expect(global.browser.action.setBadgeText).toHaveBeenCalledWith({
        tabId: 1,
        text: "5",
      });
    });

    it("leaves the text color to the global value the session paint sets (#668)", () => {
      showNumberOfCookiesInIcon(defaultTab, 5);
      showNumberOfCookiesInIcon({ ...defaultTab, id: 2 }, 0);
      expect(global.browser.action.setBadgeTextColor).not.toHaveBeenCalled();
    });

    it("should clear the badge text when the count is zero", () => {
      showNumberOfCookiesInIcon(defaultTab, 0);
      expect(global.browser.action.setBadgeText).toHaveBeenCalledWith({
        tabId: 1,
        text: "",
      });
    });

    it("should do nothing when the badge APIs are unavailable", () => {
      const originalSetBadgeText = global.browser.action.setBadgeText;
      const originalSetBadgeTextColor = global.browser.action.setBadgeTextColor;
      global.browser.action.setBadgeText = undefined as any;
      global.browser.action.setBadgeTextColor = undefined as any;
      try {
        expect(() => showNumberOfCookiesInIcon(defaultTab, 3)).not.toThrow();
      } finally {
        global.browser.action.setBadgeText = originalSetBadgeText;
        global.browser.action.setBadgeTextColor = originalSetBadgeTextColor;
      }
    });
  });

  describe("showNumberOfCookiesInTitle()", () => {
    it("should keep the list and count parsed from the existing title", async () => {
      global.browser.action.getTitle.mockResolvedValue("ADCP 1.0.0 [GREY] (7)");
      await showNumberOfCookiesInTitle(defaultTab, {});
      expect(global.browser.action.getTitle).toHaveBeenCalledWith({
        tabId: 1,
      });
      expect(global.browser.action.setTitle).toHaveBeenCalledWith({
        tabId: 1,
        title: "ADCP 1.0.0 [GREY] (7)",
      });
    });

    it("should override the existing list and count when new info is given", async () => {
      global.browser.action.getTitle.mockResolvedValue("ADCP 1.0.0 [GREY] (7)");
      await showNumberOfCookiesInTitle(defaultTab, {
        cookieLength: 3,
        listType: ListType.WHITE,
      });
      expect(global.browser.action.setTitle).toHaveBeenCalledWith({
        tabId: 1,
        title: "ADCP 1.0.0 [WHITE] (3)",
      });
    });

    // #668: a tab's own paint after its cookie count knows the whole new
    // title, so asking the browser for the current one is a wasted call.
    it("does not read the title back when both the list and the count are given", async () => {
      await showNumberOfCookiesInTitle(defaultTab, {
        cookieLength: 3,
        listType: ListType.WHITE,
      });
      expect(global.browser.action.getTitle).not.toHaveBeenCalled();
      expect(global.browser.action.setTitle).toHaveBeenCalledTimes(1);
    });

    it("writes a fresh zero count over a stale one without reading the title (#101)", async () => {
      global.browser.action.getTitle.mockResolvedValue(
        "ADCP 1.0.0 [NO LIST] (7)"
      );
      await showNumberOfCookiesInTitle(defaultTab, {
        cookieLength: 0,
        listType: "NO LIST",
      });
      expect(global.browser.action.getTitle).not.toHaveBeenCalled();
      expect(global.browser.action.setTitle).toHaveBeenCalledWith({
        tabId: 1,
        title: "ADCP 1.0.0 [NO LIST] (0)",
      });
    });

    it("reads the count back from the title when only the list is given", async () => {
      // The store-change repaint (repaintChangedTabs) has no count.
      global.browser.action.getTitle.mockResolvedValue(
        "ADCP 1.0.0 [NO LIST] (7)"
      );
      await showNumberOfCookiesInTitle(defaultTab, {
        listType: ListType.GREY,
      });
      expect(global.browser.action.getTitle).toHaveBeenCalledWith({
        tabId: 1,
      });
      expect(global.browser.action.setTitle).toHaveBeenCalledWith({
        tabId: 1,
        title: "ADCP 1.0.0 [GREY] (7)",
      });
    });

    it("reads the list back from the title when the given list is empty", async () => {
      global.browser.action.getTitle.mockResolvedValue("ADCP 1.0.0 [GREY] (7)");
      await showNumberOfCookiesInTitle(defaultTab, {
        cookieLength: 2,
        listType: "",
      });
      expect(global.browser.action.getTitle).toHaveBeenCalledTimes(1);
      expect(global.browser.action.setTitle).toHaveBeenCalledWith({
        tabId: 1,
        title: "ADCP 1.0.0 [GREY] (2)",
      });
    });

    it("should fall back to NO LIST and 0 when no data is available", async () => {
      global.browser.action.getTitle.mockResolvedValue("");
      await showNumberOfCookiesInTitle(defaultTab, {});
      expect(global.browser.action.setTitle).toHaveBeenCalledWith({
        tabId: 1,
        title: "ADCP 1.0.0 [NO LIST] (0)",
      });
    });

    it("should reset a stale non-zero count when a zero count is passed (#101)", async () => {
      global.browser.action.getTitle.mockResolvedValue("ADCP 1.0.0 [GREY] (7)");
      await showNumberOfCookiesInTitle(defaultTab, { cookieLength: 0 });
      expect(global.browser.action.setTitle).toHaveBeenCalledWith({
        tabId: 1,
        title: "ADCP 1.0.0 [GREY] (0)",
      });
    });
  });

  describe("setGlobalIcon()", () => {
    it("should set the default icon globally and on every normal tab when enabled", async () => {
      global.browser.tabs.query.mockResolvedValue([
        defaultTab,
        { ...defaultTab, id: 2 },
      ]);
      await setGlobalIcon(true);
      expect(global.browser.tabs.query).toHaveBeenCalledWith({
        windowType: "normal",
      });
      expect(global.browser.action.setIcon).toHaveBeenCalledTimes(3);
      expect(global.browser.action.setIcon).toHaveBeenNthCalledWith(1, {
        path: { 48: "/icons/icon_48.png" },
      });
      expect(global.browser.action.setIcon).toHaveBeenNthCalledWith(2, {
        path: { 48: "/icons/icon_48.png" },
        tabId: 1,
      });
      expect(global.browser.action.setIcon).toHaveBeenNthCalledWith(3, {
        path: { 48: "/icons/icon_48.png" },
        tabId: 2,
      });
    });

    it("should use the greyscale icon when disabled", async () => {
      global.browser.tabs.query.mockResolvedValue([defaultTab]);
      await setGlobalIcon(false);
      expect(global.browser.action.setIcon).toHaveBeenNthCalledWith(1, {
        path: { 48: "/icons/icon_48_greyscale.png" },
      });
      expect(global.browser.action.setIcon).toHaveBeenNthCalledWith(2, {
        path: { 48: "/icons/icon_48_greyscale.png" },
        tabId: 1,
      });
    });

    it("should skip tabs whose id is TAB_ID_NONE", async () => {
      global.browser.tabs.query.mockResolvedValue([{ ...defaultTab, id: -1 }]);
      await setGlobalIcon(true);
      expect(global.browser.action.setIcon).toHaveBeenCalledTimes(1);
    });

    it("should do nothing when action.setIcon is unavailable", async () => {
      const originalSetIcon = global.browser.action.setIcon;
      global.browser.action.setIcon = undefined as any;
      try {
        await setGlobalIcon(true);
        expect(global.browser.tabs.query).not.toHaveBeenCalled();
      } finally {
        global.browser.action.setIcon = originalSetIcon;
      }
    });
  });

  describe("setGlobalBadgeTextColor()", () => {
    it("sets the white text color once, for every tab (no tabId)", async () => {
      await setGlobalBadgeTextColor();
      expect(BADGE_TEXT_COLOR).toBe("white");
      expect(global.browser.action.setBadgeTextColor).toHaveBeenCalledTimes(1);
      expect(global.browser.action.setBadgeTextColor).toHaveBeenCalledWith({
        color: "white",
      });
    });

    it("does nothing when action.setBadgeTextColor is unavailable", async () => {
      const original = global.browser.action.setBadgeTextColor;
      global.browser.action.setBadgeTextColor = undefined as any;
      try {
        await expect(setGlobalBadgeTextColor()).resolves.toBeUndefined();
      } finally {
        global.browser.action.setBadgeTextColor = original;
      }
    });
  });

  describe("checkIfProtected()", () => {
    // #668: what one tab's paint after its cookie count costs. The title
    // needs no getTitle (the list and the count are both known), and the
    // badge text color is global, so it is not set per tab.
    it.each([true, false])(
      "makes one call per toolbar property and no getTitle for a tab with a count (active %s)",
      async (active) => {
        await checkIfProtected(buildState({ active }), defaultTab, 4);
        await flushPromises();
        expect(global.browser.action.getTitle).not.toHaveBeenCalled();
        expect(global.browser.action.setBadgeTextColor).not.toHaveBeenCalled();
        expect(global.browser.action.setTitle).toHaveBeenCalledTimes(1);
        expect(global.browser.action.setTitle).toHaveBeenCalledWith({
          tabId: 1,
          title: "ADCP 1.0.0 [NO LIST] (4)",
        });
        expect(
          global.browser.action.setBadgeBackgroundColor
        ).toHaveBeenCalledTimes(1);
        // The icon takes the color only while automatic cleaning is on.
        expect(global.browser.action.setIcon).toHaveBeenCalledTimes(
          active ? 1 : 0
        );
      }
    );

    it("still reads each tab's count back from its title when no count is given", async () => {
      global.browser.tabs.query.mockResolvedValue([
        defaultTab,
        { ...defaultTab, id: 2 },
      ]);
      global.browser.action.getTitle.mockResolvedValue(
        "ADCP 1.0.0 [NO LIST] (6)"
      );
      await checkIfProtected(buildState());
      await flushPromises();
      expect(global.browser.action.getTitle).toHaveBeenCalledTimes(2);
      for (const tabId of [1, 2]) {
        expect(global.browser.action.setTitle).toHaveBeenCalledWith({
          tabId,
          title: "ADCP 1.0.0 [NO LIST] (6)",
        });
      }
    });

    it("should show the default icon and blue badge for a whitelisted site in active mode", async () => {
      const state = buildState({
        active: true,
        lists: { default: [expressionFor(ListType.WHITE)] },
      });
      await checkIfProtected(state, defaultTab, 5);
      await flushPromises();
      expect(global.browser.action.setIcon).toHaveBeenCalledWith({
        path: { 48: "/icons/icon_48.png" },
        tabId: 1,
      });
      expect(
        global.browser.action.setBadgeBackgroundColor
      ).toHaveBeenCalledWith({ color: "blue", tabId: 1 });
    });

    it("should only set the blue badge for a whitelisted site when inactive", async () => {
      const state = buildState({
        active: false,
        lists: { default: [expressionFor(ListType.WHITE)] },
      });
      await checkIfProtected(state, defaultTab, 5);
      await flushPromises();
      expect(global.browser.action.setIcon).not.toHaveBeenCalled();
      expect(
        global.browser.action.setBadgeBackgroundColor
      ).toHaveBeenCalledWith({ color: "blue", tabId: 1 });
    });

    it("should show the yellow icon and badge for a greylisted site in active mode", async () => {
      const state = buildState({
        active: true,
        lists: { default: [expressionFor(ListType.GREY)] },
      });
      await checkIfProtected(state, defaultTab, 5);
      await flushPromises();
      expect(global.browser.action.setIcon).toHaveBeenCalledWith({
        path: { 48: "/icons/icon_48_yellow.png" },
        tabId: 1,
      });
      expect(
        global.browser.action.setBadgeBackgroundColor
      ).toHaveBeenCalledWith({ color: "#e6a32e", tabId: 1 });
    });

    it("should keep the default icon for a greylisted site when keepDefaultIcon is set", async () => {
      const state = buildState({
        active: true,
        keepDefaultIcon: true,
        lists: { default: [expressionFor(ListType.GREY)] },
      });
      await checkIfProtected(state, defaultTab, 5);
      await flushPromises();
      expect(global.browser.action.setIcon).toHaveBeenCalledWith({
        path: { 48: "/icons/icon_48.png" },
        tabId: 1,
      });
      expect(
        global.browser.action.setBadgeBackgroundColor
      ).toHaveBeenCalledWith({ color: "#e6a32e", tabId: 1 });
    });

    it("should only set the yellow badge for a greylisted site when inactive", async () => {
      const state = buildState({
        active: false,
        lists: { default: [expressionFor(ListType.GREY)] },
      });
      await checkIfProtected(state, defaultTab, 5);
      await flushPromises();
      expect(global.browser.action.setIcon).not.toHaveBeenCalled();
      expect(
        global.browser.action.setBadgeBackgroundColor
      ).toHaveBeenCalledWith({ color: "#e6a32e", tabId: 1 });
    });

    it("should fall back to red for a matched expression with an unknown list type", async () => {
      const state = buildState({
        active: true,
        lists: {
          default: [
            {
              expression: "domain.com",
              listType: "UNKNOWN" as ListType,
              storeId: "default",
            },
          ],
        },
      });
      await checkIfProtected(state, defaultTab, 5);
      await flushPromises();
      expect(global.browser.action.setIcon).toHaveBeenCalledWith({
        path: { 48: "/icons/icon_48_red.png" },
        tabId: 1,
      });
      expect(
        global.browser.action.setBadgeBackgroundColor
      ).toHaveBeenCalledWith({ color: "red", tabId: 1 });
    });

    it("should only set the red badge for an unknown list type when inactive", async () => {
      const state = buildState({
        active: false,
        lists: {
          default: [
            {
              expression: "domain.com",
              listType: "UNKNOWN" as ListType,
              storeId: "default",
            },
          ],
        },
      });
      await checkIfProtected(state, defaultTab, 5);
      await flushPromises();
      expect(global.browser.action.setIcon).not.toHaveBeenCalled();
      expect(
        global.browser.action.setBadgeBackgroundColor
      ).toHaveBeenCalledWith({ color: "red", tabId: 1 });
    });

    it("should show the default icon for an unmatched site with zero cookies in active mode", async () => {
      const state = buildState({ active: true });
      await checkIfProtected(state, defaultTab, 0);
      await flushPromises();
      expect(global.browser.action.setIcon).toHaveBeenCalledWith({
        path: { 48: "/icons/icon_48.png" },
        tabId: 1,
      });
      expect(
        global.browser.action.setBadgeBackgroundColor
      ).toHaveBeenCalledWith({ color: "blue", tabId: 1 });
    });

    it("should only set the blue badge for an unmatched site with zero cookies when inactive", async () => {
      const state = buildState({ active: false });
      await checkIfProtected(state, defaultTab, 0);
      await flushPromises();
      expect(global.browser.action.setIcon).not.toHaveBeenCalled();
      expect(
        global.browser.action.setBadgeBackgroundColor
      ).toHaveBeenCalledWith({ color: "blue", tabId: 1 });
    });

    it("should show the red icon for an unmatched site with cookies in active mode", async () => {
      const state = buildState({ active: true });
      await checkIfProtected(state, defaultTab, 5);
      await flushPromises();
      expect(global.browser.action.setIcon).toHaveBeenCalledWith({
        path: { 48: "/icons/icon_48_red.png" },
        tabId: 1,
      });
      expect(
        global.browser.action.setBadgeBackgroundColor
      ).toHaveBeenCalledWith({ color: "red", tabId: 1 });
    });

    it("should treat a tab without url as unmatched even when expressions exist (#101)", async () => {
      // An empty hostname must not inherit the first expression of the
      // list: URL-less tabs (new tab page, chrome:// pages) match nothing.
      const state = buildState({
        active: true,
        lists: { default: [expressionFor(ListType.WHITE)] },
      });
      await checkIfProtected(
        state,
        { ...defaultTab, cookieStoreId: undefined, url: undefined },
        5
      );
      await flushPromises();
      expect(global.browser.action.setIcon).toHaveBeenCalledWith({
        path: { 48: "/icons/icon_48_red.png" },
        tabId: 1,
      });
    });

    it("should treat a tab without url as unmatched when the list is empty", async () => {
      const state = buildState({ active: true });
      await checkIfProtected(
        state,
        { ...defaultTab, cookieStoreId: undefined, url: undefined },
        5
      );
      await flushPromises();
      expect(global.browser.action.setIcon).toHaveBeenCalledWith({
        path: { 48: "/icons/icon_48_red.png" },
        tabId: 1,
      });
    });

    it("should query every normal tab when no tab is given", async () => {
      global.browser.tabs.query.mockResolvedValue([defaultTab]);
      const state = buildState({ active: false });
      await checkIfProtected(state);
      await flushPromises();
      expect(global.browser.tabs.query).toHaveBeenCalledWith({
        windowType: "normal",
      });
      // Unmatched with an undefined cookie count falls into the red branch.
      expect(
        global.browser.action.setBadgeBackgroundColor
      ).toHaveBeenCalledWith({ color: "red", tabId: 1 });
    });

    it("should repaint every open tab of a kept site, not only the active one", async () => {
      // Regression for #263: keeping a site from the popup only recolored
      // the active tab; background tabs of the same site kept the red icon.
      const backgroundTab = { ...defaultTab, id: 2, active: false };
      global.browser.tabs.query.mockResolvedValue([defaultTab, backgroundTab]);
      const state = buildState({
        active: true,
        lists: { default: [expressionFor(ListType.WHITE)] },
      });
      await checkIfProtected(state);
      await flushPromises();
      expect(global.browser.action.setIcon).toHaveBeenCalledWith({
        path: { 48: "/icons/icon_48.png" },
        tabId: 1,
      });
      expect(global.browser.action.setIcon).toHaveBeenCalledWith({
        path: { 48: "/icons/icon_48.png" },
        tabId: 2,
      });
    });

    it("should repaint every open tab red when no rule matches anymore", async () => {
      const backgroundTab = { ...defaultTab, id: 2, active: false };
      global.browser.tabs.query.mockResolvedValue([defaultTab, backgroundTab]);
      const state = buildState({ active: true });
      await checkIfProtected(state);
      await flushPromises();
      expect(global.browser.action.setIcon).toHaveBeenCalledWith({
        path: { 48: "/icons/icon_48_red.png" },
        tabId: 1,
      });
      expect(global.browser.action.setIcon).toHaveBeenCalledWith({
        path: { 48: "/icons/icon_48_red.png" },
        tabId: 2,
      });
    });

    it("should set the title with the matched list type and cookie count", async () => {
      const state = buildState({
        lists: { default: [expressionFor(ListType.WHITE)] },
      });
      await checkIfProtected(state, defaultTab, 2);
      await flushPromises();
      expect(global.browser.action.setTitle).toHaveBeenCalledWith({
        tabId: 1,
        title: "ADCP 1.0.0 [WHITE] (2)",
      });
    });

    it("should set a NO LIST title for an unmatched site", async () => {
      const state = buildState();
      await checkIfProtected(state, defaultTab, 0);
      await flushPromises();
      expect(global.browser.action.setTitle).toHaveBeenCalledWith({
        tabId: 1,
        title: "ADCP 1.0.0 [NO LIST] (0)",
      });
    });

    // Issue #478: a Chrome tab carries no cookieStoreId, so the rule lookup
    // must pick the list by the incognito flag, like cleanup does.
    const chromeTab = (incognito: boolean): browser.tabs.Tab => ({
      ...defaultTab,
      cookieStoreId: undefined,
      incognito,
    });
    const splitLists = (): StoreIdToExpressionList => ({
      default: [expressionFor(ListType.GREY)],
      private: [{ ...expressionFor(ListType.WHITE), storeId: "private" }],
    });

    it("looks up an incognito Chrome tab's rule in the private list", async () => {
      const state = buildState({ lists: splitLists() });
      await checkIfProtected(state, chromeTab(true), 2);
      await flushPromises();
      expect(global.browser.action.setTitle).toHaveBeenCalledWith({
        tabId: 1,
        title: "ADCP 1.0.0 [WHITE] (2)",
      });
    });

    it("looks up a normal Chrome tab's rule in the default list", async () => {
      const state = buildState({ lists: splitLists() });
      await checkIfProtected(state, chromeTab(false), 2);
      await flushPromises();
      expect(global.browser.action.setTitle).toHaveBeenCalledWith({
        tabId: 1,
        title: "ADCP 1.0.0 [GREY] (2)",
      });
    });
  });

  // #644: the repaint after a store change touches only the tabs whose
  // toolbar the change alters, and none for a change the toolbar doesn't
  // show (a cleanup's counter and activity-log updates, most settings).
  describe("repaintChangedTabs()", () => {
    const tabAt = (
      id: number,
      url: string,
      more: Partial<browser.tabs.Tab> = {}
    ): browser.tabs.Tab => ({
      ...defaultTab,
      active: id === 1,
      id,
      url,
      ...more,
    });
    const keptTab = tabAt(1, "https://domain.com");
    const keptBackgroundTab = tabAt(2, "https://domain.com/page");
    const otherTab = tabAt(3, "https://example.com");
    const whiteTab = tabAt(4, "https://white.com");
    const containerTab = tabAt(5, "https://domain.com", {
      cookieStoreId: "firefox-container-1",
    });
    const whiteRule: Expression = {
      expression: "white.com",
      listType: ListType.WHITE,
      storeId: "default",
    };

    const withSetting = (
      state: State,
      name: SettingID,
      value: boolean | number | string
    ): State => ({
      ...state,
      settings: { ...state.settings, [name]: { name, value } },
    });

    /** Ids of the tabs any toolbar call went to, in order, once each. */
    const touchedTabIds = (): number[] =>
      [
        ...new Set(
          [
            global.browser.action.getTitle,
            global.browser.action.setTitle,
            global.browser.action.setIcon,
            global.browser.action.setBadgeBackgroundColor,
          ]
            .flatMap((fn) => fn.mock.calls)
            .map(([details]) => details.tabId as number)
        ),
      ].sort((a, b) => a - b);

    beforeEach(() => {
      global.browser.tabs.query.mockResolvedValue([
        keptTab,
        keptBackgroundTab,
        otherTab,
      ]);
    });

    it("queries no tab for a change the toolbar doesn't show", async () => {
      const before = buildState({
        lists: { default: [expressionFor(ListType.WHITE)] },
      });
      const after: State = {
        ...withSetting(before, SettingID.NOTIFY_DURATION, 4),
        activityLog: [
          {
            dateTime: "2026-12-04T10:00:00.000Z",
            recentlyCleaned: 2,
            siteDataCleaned: false,
            storeIds: { default: [] },
          },
        ],
        cache: { browserDetect: "firefox" },
        cookieDeletedCounterSession: 2,
        cookieDeletedCounterTotal: 2,
      };
      await repaintChangedTabs(before, after);
      await flushPromises();
      expect(global.browser.tabs.query).not.toHaveBeenCalled();
      expect(touchedTabIds()).toEqual([]);
    });

    it("repaints every open tab of a site that was just kept, and no other tab", async () => {
      // #263: background tabs of the kept site follow, not only the
      // active one.
      const before = buildState();
      const after = buildState({
        lists: { default: [expressionFor(ListType.WHITE)] },
      });
      await repaintChangedTabs(before, after);
      await flushPromises();
      expect(touchedTabIds()).toEqual([1, 2]);
      for (const tabId of [1, 2]) {
        expect(global.browser.action.setTitle).toHaveBeenCalledWith({
          tabId,
          title: "ADCP 1.0.0 [WHITE] (0)",
        });
        expect(global.browser.action.setIcon).toHaveBeenCalledWith({
          path: { 48: "/icons/icon_48.png" },
          tabId,
        });
      }
    });

    it("repaints a site's tabs red when its rule is removed, and no other tab", async () => {
      const before = buildState({
        lists: { default: [expressionFor(ListType.WHITE)] },
      });
      const after = buildState();
      await repaintChangedTabs(before, after);
      await flushPromises();
      expect(touchedTabIds()).toEqual([1, 2]);
      expect(global.browser.action.setTitle).toHaveBeenCalledWith({
        tabId: 2,
        title: "ADCP 1.0.0 [NO LIST] (0)",
      });
      expect(global.browser.action.setIcon).toHaveBeenCalledWith({
        path: { 48: "/icons/icon_48_red.png" },
        tabId: 2,
      });
    });

    it("keeps the cookie count the title already shows", async () => {
      global.browser.action.getTitle.mockResolvedValue(
        "ADCP 1.0.0 [NO LIST] (7)"
      );
      await repaintChangedTabs(
        buildState(),
        buildState({ lists: { default: [expressionFor(ListType.GREY)] } })
      );
      await flushPromises();
      // No count here, so the title is still read back (#668 keeps it).
      expect(global.browser.action.getTitle).toHaveBeenCalledWith({
        tabId: 1,
      });
      expect(global.browser.action.setTitle).toHaveBeenCalledWith({
        tabId: 1,
        title: "ADCP 1.0.0 [GREY] (7)",
      });
    });

    it("repaints only the tabs whose icon keepDefaultIcon changes", async () => {
      global.browser.tabs.query.mockResolvedValue([
        keptTab,
        otherTab,
        whiteTab,
      ]);
      const lists = { default: [expressionFor(ListType.GREY), whiteRule] };
      const before = buildState({ keepDefaultIcon: false, lists });
      const after = buildState({ keepDefaultIcon: true, lists });
      await repaintChangedTabs(before, after);
      await flushPromises();
      // The yellow and the red tab go back to the plain icon; the kept
      // white.com tab had it already.
      expect(touchedTabIds()).toEqual([1, 3]);
      expect(global.browser.action.setIcon).toHaveBeenCalledWith({
        path: { 48: "/icons/icon_48.png" },
        tabId: 1,
      });
      expect(
        global.browser.action.setBadgeBackgroundColor
      ).toHaveBeenCalledWith({ color: "#e6a32e", tabId: 1 });
      expect(
        global.browser.action.setBadgeBackgroundColor
      ).toHaveBeenCalledWith({ color: "red", tabId: 3 });
    });

    it("repaints every tab when automatic cleaning is switched off", async () => {
      const before = buildState({ active: true });
      const after = buildState({ active: false });
      await repaintChangedTabs(before, after);
      await flushPromises();
      expect(touchedTabIds()).toEqual([1, 2, 3]);
      // Off, only the badge takes the color (setGlobalIcon greys the icon).
      expect(global.browser.action.setIcon).not.toHaveBeenCalled();
      expect(
        global.browser.action.setBadgeBackgroundColor
      ).toHaveBeenCalledWith({ color: "red", tabId: 3 });
    });

    it("repaints a container tab when the containers setting changes", async () => {
      global.browser.tabs.query.mockResolvedValue([keptTab, containerTab]);
      const lists = { default: [expressionFor(ListType.WHITE)] };
      const before = withSetting(
        buildState({ lists }),
        SettingID.CONTEXTUAL_IDENTITIES,
        false
      );
      const after = withSetting(before, SettingID.CONTEXTUAL_IDENTITIES, true);
      await repaintChangedTabs(before, after);
      await flushPromises();
      // The container's own list is empty, so its tab loses the rule it
      // had from the default list while containers were off.
      expect(touchedTabIds()).toEqual([5]);
      expect(global.browser.action.setTitle).toHaveBeenCalledWith({
        tabId: 5,
        title: "ADCP 1.0.0 [NO LIST] (0)",
      });
    });

    it("repaints every tab when the state it was painted for is unknown", async () => {
      await repaintChangedTabs(undefined, buildState());
      await flushPromises();
      expect(touchedTabIds()).toEqual([1, 2, 3]);
    });

    it("lists in TOOLBAR_SETTINGS exactly the settings a tab's paint reads", async () => {
      // A setting the paint reads but TOOLBAR_SETTINGS leaves out would
      // never repaint the toolbar when it changes.
      const readSettings = new Set<string>();
      const readKeys = new Set<string>();
      const tracked = (state: State): State => {
        const settings = new Proxy(state.settings, {
          get: (target, key, receiver) => {
            if (typeof key === "string") readSettings.add(key);
            return Reflect.get(target, key, receiver);
          },
        });
        return new Proxy(state, {
          get: (target, key, receiver) => {
            if (typeof key === "string") readKeys.add(key);
            return key === "settings"
              ? settings
              : Reflect.get(target, key, receiver);
          },
        });
      };
      const lists = { default: [expressionFor(ListType.GREY), whiteRule] };
      const tabs = [keptTab, otherTab, whiteTab, containerTab];
      for (const active of [true, false]) {
        for (const keepDefaultIcon of [true, false]) {
          const state = tracked(buildState({ active, keepDefaultIcon, lists }));
          for (const cookieLength of [undefined, 0, 3]) {
            for (const tab of tabs) {
              await checkIfProtected(state, tab, cookieLength);
            }
          }
          global.browser.tabs.query.mockResolvedValue(tabs);
          await repaintChangedTabs(
            tracked(buildState({ active: !active, keepDefaultIcon, lists })),
            state
          );
        }
      }
      await flushPromises();
      expect([...readSettings].sort()).toEqual([...TOOLBAR_SETTINGS].sort());
      expect([...readKeys].sort()).toEqual(["lists", "settings"]);
    });
  });

  // Wake-ups skip the start's all-tab paint: the browser keeps each tab's
  // toolbar while the background is stopped, and storage.session tells a
  // new browser session from a wake-up.
  describe("paintToolbarOncePerSession()", () => {
    const session = global.browser.storage.session;
    const otherTab = { ...defaultTab, id: 2, url: "https://other.com" };

    beforeEach(() => {
      session.get.mockResolvedValue({});
      session.set.mockResolvedValue(undefined);
      global.browser.tabs.query.mockResolvedValue([defaultTab, otherTab]);
    });

    it("paints the global icon and every tab, then marks the session", async () => {
      const state = buildState({ active: true });
      await expect(paintToolbarOncePerSession(state)).resolves.toBe(true);
      await flushPromises();
      expect(session.get).toHaveBeenCalledWith({
        [TOOLBAR_PAINTED_KEY]: false,
      });
      expect(global.browser.action.setIcon).toHaveBeenCalledWith({
        path: { 48: "/icons/icon_48.png" },
      });
      for (const tabId of [1, 2]) {
        expect(global.browser.action.setTitle).toHaveBeenCalledWith({
          tabId,
          title: "ADCP 1.0.0 [NO LIST] (0)",
        });
      }
      expect(session.set).toHaveBeenCalledWith({ [TOOLBAR_PAINTED_KEY]: true });
    });

    it("sets the badge text color once, globally, instead of on every tab (#668)", async () => {
      await paintToolbarOncePerSession(buildState({ active: true }));
      await flushPromises();
      expect(global.browser.action.setBadgeTextColor).toHaveBeenCalledTimes(1);
      expect(global.browser.action.setBadgeTextColor).toHaveBeenCalledWith({
        color: BADGE_TEXT_COLOR,
      });
    });

    it("paints the grey global icon while automatic cleaning is off", async () => {
      await paintToolbarOncePerSession(buildState({ active: false }));
      expect(global.browser.action.setIcon).toHaveBeenCalledWith({
        path: { 48: "/icons/icon_48_greyscale.png" },
      });
    });

    it("paints nothing on a wake-up in the same browser session", async () => {
      session.get.mockResolvedValue({ [TOOLBAR_PAINTED_KEY]: true });
      await expect(paintToolbarOncePerSession(buildState())).resolves.toBe(
        false
      );
      await flushPromises();
      expect(global.browser.tabs.query).not.toHaveBeenCalled();
      expect(global.browser.action.setIcon).not.toHaveBeenCalled();
      expect(global.browser.action.setTitle).not.toHaveBeenCalled();
      // The browser kept the global text color too (row 16 reads it back).
      expect(global.browser.action.setBadgeTextColor).not.toHaveBeenCalled();
      expect(session.set).not.toHaveBeenCalled();
    });

    it("paints when storage.session cannot be read", async () => {
      session.get.mockRejectedValue(new Error("unavailable"));
      await expect(paintToolbarOncePerSession(buildState())).resolves.toBe(
        true
      );
      expect(global.browser.tabs.query).toHaveBeenCalled();
    });

    it("paints on every start without storage.session", async () => {
      const storage = global.browser.storage as { session?: unknown };
      delete storage.session;
      try {
        await expect(paintToolbarOncePerSession(buildState())).resolves.toBe(
          true
        );
        await expect(paintToolbarOncePerSession(buildState())).resolves.toBe(
          true
        );
      } finally {
        storage.session = session;
      }
      expect(global.browser.tabs.query).toHaveBeenCalledTimes(4);
      expect(global.browser.action.setBadgeTextColor).toHaveBeenCalledTimes(2);
    });

    it("leaves the session unmarked when the paint fails", async () => {
      global.browser.tabs.query.mockRejectedValue(new Error("boom"));
      await expect(paintToolbarOncePerSession(buildState())).rejects.toThrow(
        "boom"
      );
      expect(session.set).not.toHaveBeenCalled();
    });

    it("still reports the paint when marking the session fails", async () => {
      session.set.mockRejectedValue(new Error("quota"));
      await expect(paintToolbarOncePerSession(buildState())).resolves.toBe(
        true
      );
    });
  });

  describe.each([
    ["Chromium", "No tab with id: 99."],
    ["Firefox", "Invalid tab ID: 99"],
  ])("closed tabs (missing-tab rejections, %s wording)", (_browser, text) => {
    // TabEvents.onTabUpdate delays paints by ~750 ms, so a tab can close
    // before browser.action.* runs; Chromium rejects those calls with
    // "No tab with id: N". The service swallows exactly that rejection —
    // vitest fails the run on any unhandled rejection, which is the real
    // assertion behind these tests.
    const missingTab = () => new Error(text);

    it("skips the whole title paint when getTitle says the tab is gone", async () => {
      global.browser.action.getTitle.mockRejectedValue(missingTab());
      await expect(
        showNumberOfCookiesInTitle(defaultTab, { cookieLength: 3 })
      ).resolves.toBeUndefined();
      expect(global.browser.action.setTitle).not.toHaveBeenCalled();
    });

    it("re-throws non-missing-tab errors from getTitle", async () => {
      global.browser.action.getTitle.mockRejectedValue(new Error("boom"));
      await expect(
        showNumberOfCookiesInTitle(defaultTab, { cookieLength: 3 })
      ).rejects.toThrow("boom");
    });

    it("resolves when only setTitle rejects with a missing tab", async () => {
      global.browser.action.setTitle.mockRejectedValue(missingTab());
      await expect(
        showNumberOfCookiesInTitle(defaultTab, { cookieLength: 3 })
      ).resolves.toBeUndefined();
      await flushPromises();
    });

    it("keeps badge painting silent when the tab closed", async () => {
      global.browser.action.setBadgeText.mockRejectedValue(missingTab());
      global.browser.action.setBadgeTextColor.mockRejectedValue(missingTab());
      expect(() => showNumberOfCookiesInIcon(defaultTab, 5)).not.toThrow();
      await flushPromises();
    });

    it("completes checkIfProtected when every paint hits a closed tab", async () => {
      global.browser.action.getTitle.mockRejectedValue(missingTab());
      global.browser.action.setIcon.mockRejectedValue(missingTab());
      global.browser.action.setBadgeBackgroundColor.mockRejectedValue(
        missingTab()
      );
      const state = buildState({ active: true });
      await expect(
        checkIfProtected(state, defaultTab, 2)
      ).resolves.toBeUndefined();
      await flushPromises();
    });

    it("keeps repainting the remaining tabs when one closed mid-loop", async () => {
      const secondTab = { ...defaultTab, id: 2 };
      global.browser.tabs.query.mockResolvedValue([defaultTab, secondTab]);
      global.browser.action.setIcon
        .mockResolvedValueOnce(undefined) // global (no tabId) call
        .mockRejectedValueOnce(missingTab()) // tab 1 just closed
        .mockResolvedValue(undefined);
      await expect(setGlobalIcon(true)).resolves.toBeUndefined();
      await flushPromises();
      expect(global.browser.action.setIcon).toHaveBeenCalledWith(
        expect.objectContaining({ tabId: 2 })
      );
    });
  });
});
