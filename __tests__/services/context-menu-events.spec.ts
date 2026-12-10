/**
 * Copyright (c) 2020-2022 Kenneth Tran and CAD Team (https://github.com/Cookie-AutoDelete/Cookie-AutoDelete/graphs/contributors)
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

import { ListType, SettingID } from "@/typings/enums";
import { when } from "jest-when";

import * as Actions from "@/redux/actions";
import { initialState } from "@/redux/state";
// tslint:disable-next-line: import-name
import createStore from "@/redux/store";
import { ReduxConstants } from "@/typings/redux-constants";
import * as CleanupService from "@/services/cleanup-service";
import ContextMenuEvents from "@/services/context-menu-events";
import * as Lib from "@/services/libs";
import StoreUser from "@/services/store-user";

const spyActions: JestSpyObject = global.generateSpies(Actions);

const spyCleanupService: JestSpyObject = global.generateSpies(CleanupService);

const spyLib: JestSpyObject = global.generateSpies(Lib);

const store = createStore(initialState);
StoreUser.init(store);

class TestStore extends StoreUser {
  public static addCache(payload: any) {
    StoreUser.store.dispatch({
      payload,
      type: ReduxConstants.ADD_CACHE,
    });
  }

  public static changeSetting(
    name: SettingID,
    value: string | boolean | number
  ) {
    StoreUser.store.dispatch(Actions.updateSetting({ name, value }));
  }

  public static resetSetting() {
    StoreUser.store.dispatch(Actions.resetSettings());
  }
}

class TestContextMenuEvents extends ContextMenuEvents {
  public static getIsInitialized() {
    return ContextMenuEvents.isInitialized;
  }
  public static setIsInitialized(value: boolean) {
    ContextMenuEvents.isInitialized = value;
  }
  public static spyAddNewExpression = jest.spyOn(
    ContextMenuEvents,
    "addNewExpression" as never
  );
}

const sampleTab: browser.tabs.Tab = {
  active: true,
  cookieStoreId: "0",
  discarded: false,
  hidden: false,
  highlighted: false,
  incognito: false,
  index: 0,
  isArticle: false,
  isInReaderMode: false,
  lastAccessed: 12345678,
  pinned: false,
  url: "https://www.example.com",
  windowId: 1,
};

const defaultOnClickData: browser.contextMenus.OnClickData = {
  editable: false,
  menuItemId: "replaceMe",
  modifiers: [],
};

const sampleClickLink: browser.contextMenus.OnClickData = {
  ...defaultOnClickData,
  linkUrl: "https://link.cad",
};

const sampleClickPage: browser.contextMenus.OnClickData = {
  ...defaultOnClickData,
  pageUrl: "https://page.cad",
};

const sampleClickText: browser.contextMenus.OnClickData = {
  ...defaultOnClickData,
  selectionText: "selectedText",
};

const sampleClickTextMultiple: browser.contextMenus.OnClickData = {
  ...defaultOnClickData,
  selectionText: "selectedText, MultipleText, ThirdText",
};

describe("ContextMenuEvents", () => {
  beforeAll(() => {
    when(global.browser.runtime.getManifest)
      .calledWith()
      .mockReturnValue({ version: "0.12.34" } as never);
    // checkIfProtected queries the active tabs and iterates the result; an
    // unmocked query resolves undefined and every repaint leaks an unhandled
    // rejection. The addExpression thunk used to end in that call; #438 moved
    // the repaint to the store subscriber, which this spec does not register,
    // so the mock stays as a guard should a repaint return to this path.
    when(global.browser.tabs.query)
      .calledWith(expect.any(Object))
      .mockResolvedValue([] as never);
  });
  afterEach(() => {
    TestStore.resetSetting();
  });

  describe("menuInit", () => {
    it("should do nothing if browser.contextMenus do not exist", () => {
      // Override setup of browser.contextMenus
      const jestContextMenus = global.browser.contextMenus;
      global.browser.contextMenus = undefined as any;
      ContextMenuEvents.menuInit();
      expect(spyLib.getSetting).not.toHaveBeenCalled();
      // Restore browser.contextMenus for future tests
      global.browser.contextMenus = jestContextMenus;
    });
    it("should do nothing if contextMenus setting is disabled", () => {
      TestStore.changeSetting(SettingID.CONTEXT_MENUS, false);
      ContextMenuEvents.menuInit();
      expect(global.browser.contextMenus.create).not.toHaveBeenCalled();
    });
    it("should create its menus contextMenus setting is enabled and none was created beforehand", async () => {
      // menuInit is async in MV3: it awaits contextMenus.removeAll first so
      // menu creation is idempotent across service worker wakes. The
      // onClicked listener now registers once at the top level of
      // background.ts, so menuInit no longer touches listeners at all.
      TestStore.changeSetting(SettingID.CONTEXT_MENUS, true);
      await ContextMenuEvents.menuInit();
      expect(TestContextMenuEvents.getIsInitialized()).toBe(true);
      expect(global.browser.contextMenus.removeAll).toHaveBeenCalledTimes(1);
      expect(global.browser.contextMenus.create).toHaveBeenCalledTimes(35);
      expect(
        global.browser.contextMenus.onClicked.addListener
      ).not.toHaveBeenCalled();
    });
    it("should do nothing if contextMenus setting is enabled and menus were already created", async () => {
      TestStore.changeSetting(SettingID.CONTEXT_MENUS, true);
      TestContextMenuEvents.setIsInitialized(true);
      await ContextMenuEvents.menuInit();
      expect(global.browser.contextMenus.create).not.toHaveBeenCalled();
    });
  });

  describe("menuClear", () => {
    it("should work", async () => {
      TestContextMenuEvents.setIsInitialized(true);
      await ContextMenuEvents.menuClear();
      expect(global.browser.contextMenus.removeAll).toHaveBeenCalledTimes(1);
      expect(TestContextMenuEvents.getIsInitialized()).toBe(false);
    });
    it("should do nothing if browser.contextMenus do not exist (#706)", async () => {
      // Firefox for Android has no contextMenus API.
      const jestContextMenus = global.browser.contextMenus;
      global.browser.contextMenus = undefined as any;
      try {
        await expect(ContextMenuEvents.menuClear()).resolves.toBeUndefined();
      } finally {
        global.browser.contextMenus = jestContextMenus;
      }
      expect(global.browser.contextMenus.removeAll).not.toHaveBeenCalled();
    });
  });

  describe("updateMenuItemCheckbox", () => {
    it("should work", () => {
      when(global.browser.contextMenus.update)
        .calledWith(expect.any(String), expect.any(Object))
        .mockResolvedValue(true as never);
      ContextMenuEvents.updateMenuItemCheckbox("test", true);
      expect(global.browser.contextMenus.update).toHaveBeenCalledTimes(1);
    });
    it("should do nothing if browser.contextMenus do not exist (#706)", () => {
      // Firefox for Android has no contextMenus API; this used to throw
      // "can't access property "update"" on every automatic-deleting toggle.
      const jestContextMenus = global.browser.contextMenus;
      global.browser.contextMenus = undefined as any;
      try {
        expect(() =>
          ContextMenuEvents.updateMenuItemCheckbox(
            ContextMenuEvents.MenuID.ACTIVE_MODE,
            true
          )
        ).not.toThrow();
      } finally {
        global.browser.contextMenus = jestContextMenus;
      }
      expect(global.browser.contextMenus.update).not.toHaveBeenCalled();
    });
  });

  // While the above test does also call onCreatedOrUpdated, we need a fail catch
  describe("onCreatedOrUpdated", () => {
    it("should show error if failed", () => {
      global.browser.runtime.lastError = "testError" as any;
      ContextMenuEvents.onCreatedOrUpdated();
      // The if statements both perform adcpLog, so we need to check for the error one.
      expect(spyLib.adcpLog.mock.calls[0][0].msg.indexOf("testError")).not.toBe(
        -1
      );
      expect(spyLib.adcpLog.mock.calls[0][0].type).toBe("error");
      global.browser.runtime.lastError = undefined;
    });
  });

  // This test block will also consume coverage for addNewExpression
  describe("onContextMenuClicked - aka the big switch statement", () => {
    beforeAll(() => {
      // Required otherwise NodeJS will complain about unhandledPromiseRejects
      when(spyCleanupService.cleanCookiesOperation)
        .calledWith(expect.any(Object), expect.any(Object))
        .mockResolvedValue(undefined as never);
      when(spyCleanupService.clearCookiesForThisDomain)
        .calledWith(expect.any(Object), expect.any(Object))
        .mockResolvedValue(true as never);
      when(spyCleanupService.clearLocalStorageForThisDomain)
        .calledWith(expect.any(Object), expect.any(Object))
        .mockResolvedValue(true as never);
    });
    it("should show warning through adcpLog if menuId given is unknown", () => {
      ContextMenuEvents.onContextMenuClicked(defaultOnClickData, sampleTab);
      expect(
        spyLib.adcpLog.mock.calls[1][0].msg.indexOf("unknown menu id")
      ).not.toBe(-1);
      expect(spyLib.adcpLog.mock.calls[1][0].type).toBe("warn");
    });
    // Manual Clean Menu
    it("Trigger Normal Clean", () => {
      ContextMenuEvents.onContextMenuClicked(
        {
          ...defaultOnClickData,
          menuItemId: ContextMenuEvents.MenuID.CLEAN,
        },
        sampleTab
      );
      expect(spyCleanupService.cleanCookiesOperation).toHaveBeenCalledWith(
        expect.any(Object),
        {
          greyCleanup: false,
          ignoreOpenTabs: false,
        }
      );
    });
    it("Trigger Clean, Include Open Tabs", () => {
      ContextMenuEvents.onContextMenuClicked(
        {
          ...defaultOnClickData,
          menuItemId: ContextMenuEvents.MenuID.CLEAN_OPEN,
        },
        sampleTab
      );
      expect(spyCleanupService.cleanCookiesOperation).toHaveBeenCalledWith(
        expect.any(Object),
        {
          greyCleanup: false,
          ignoreOpenTabs: true,
        }
      );
    });
    it("Trigger Clear All Site Data For This Domain", () => {
      ContextMenuEvents.onContextMenuClicked(
        {
          ...defaultOnClickData,
          menuItemId: `${ContextMenuEvents.MenuID.MANUAL_CLEAN_SITEDATA}All`,
        },
        sampleTab
      );
      expect(spyCleanupService.clearSiteDataForThisDomain).toHaveBeenCalledWith(
        expect.any(Object),
        "All",
        expect.any(String),
        expect.any(String),
        // The tab's own store, where marker cookies are looked up.
        "0"
      );
    });
    it("Clear Site Data For This Domain was clicked, but hostname was blank", () => {
      ContextMenuEvents.onContextMenuClicked(
        {
          ...defaultOnClickData,
          menuItemId: `${ContextMenuEvents.MenuID.MANUAL_CLEAN_SITEDATA}All`,
        },
        { ...sampleTab, url: "about:blank" }
      );
      expect(
        spyCleanupService.clearSiteDataForThisDomain
      ).not.toHaveBeenCalled();
    });
    it("Trigger Clear Cache For This Domain", () => {
      ContextMenuEvents.onContextMenuClicked(
        {
          ...defaultOnClickData,
          menuItemId: `${ContextMenuEvents.MenuID.MANUAL_CLEAN_SITEDATA}Cache`,
        },
        sampleTab
      );
      expect(spyCleanupService.clearSiteDataForThisDomain).toHaveBeenCalledWith(
        expect.any(Object),
        "Cache",
        expect.any(String),
        expect.any(String),
        // The tab's own store, where marker cookies are looked up.
        "0"
      );
    });
    it("Trigger Clear Cookies For This Domain", () => {
      ContextMenuEvents.onContextMenuClicked(
        {
          ...defaultOnClickData,
          menuItemId: `${ContextMenuEvents.MenuID.MANUAL_CLEAN_SITEDATA}Cookies`,
        },
        sampleTab
      );
      expect(spyCleanupService.clearCookiesForThisDomain).toHaveBeenCalled();
    });
    it("Trigger Clear IndexedDB For This Domain", () => {
      ContextMenuEvents.onContextMenuClicked(
        {
          ...defaultOnClickData,
          menuItemId: `${ContextMenuEvents.MenuID.MANUAL_CLEAN_SITEDATA}IndexedDB`,
        },
        sampleTab
      );
      expect(spyCleanupService.clearSiteDataForThisDomain).toHaveBeenCalledWith(
        expect.any(Object),
        "IndexedDB",
        expect.any(String),
        expect.any(String),
        // The tab's own store, where marker cookies are looked up.
        "0"
      );
    });
    it("Trigger Clear LocalStorage For This Domain", () => {
      ContextMenuEvents.onContextMenuClicked(
        {
          ...defaultOnClickData,
          menuItemId: `${ContextMenuEvents.MenuID.MANUAL_CLEAN_SITEDATA}LocalStorage`,
        },
        sampleTab
      );
      expect(
        spyCleanupService.clearLocalStorageForThisDomain
      ).toHaveBeenCalledTimes(1);
    });
    it("Trigger Clear Plugin Data For This Domain", () => {
      ContextMenuEvents.onContextMenuClicked(
        {
          ...defaultOnClickData,
          menuItemId: `${ContextMenuEvents.MenuID.MANUAL_CLEAN_SITEDATA}PluginData`,
        },
        sampleTab
      );
      expect(spyCleanupService.clearSiteDataForThisDomain).toHaveBeenCalledWith(
        expect.any(Object),
        "PluginData",
        expect.any(String),
        expect.any(String),
        // The tab's own store, where marker cookies are looked up.
        "0"
      );
    });
    it("Trigger Clear Service Workers For This Domain", () => {
      ContextMenuEvents.onContextMenuClicked(
        {
          ...defaultOnClickData,
          menuItemId: `${ContextMenuEvents.MenuID.MANUAL_CLEAN_SITEDATA}ServiceWorkers`,
        },
        sampleTab
      );
      expect(spyCleanupService.clearSiteDataForThisDomain).toHaveBeenCalledWith(
        expect.any(Object),
        "ServiceWorkers",
        expect.any(String),
        expect.any(String),
        // The tab's own store, where marker cookies are looked up.
        "0"
      );
    });
    it("Clear Site Data passes the tab URL's explicit port along", () => {
      ContextMenuEvents.onContextMenuClicked(
        {
          ...defaultOnClickData,
          menuItemId: `${ContextMenuEvents.MenuID.MANUAL_CLEAN_SITEDATA}All`,
        },
        { ...sampleTab, url: "https://www.example.com:8443/app" }
      );
      // browsingData removals are origin-scoped; a non-default port must
      // reach prepareCleanupDomains or that origin's storage survives.
      expect(spyCleanupService.clearSiteDataForThisDomain).toHaveBeenCalledWith(
        expect.any(Object),
        "All",
        expect.any(String),
        "8443",
        // The tab's own store, where marker cookies are looked up.
        "0"
      );
    });
    it("Unknown Site Data Type was pass in.  Extreme case.", () => {
      ContextMenuEvents.onContextMenuClicked(
        {
          ...defaultOnClickData,
          menuItemId: `${ContextMenuEvents.MenuID.MANUAL_CLEAN_SITEDATA}Test`,
        },
        sampleTab
      );
      expect(
        spyCleanupService.clearSiteDataForThisDomain
      ).not.toHaveBeenCalled();
    });
    // Add Expression via link
    it("Trigger LINK_ADD_GREY_DOMAIN", () => {
      ContextMenuEvents.onContextMenuClicked(
        {
          ...sampleClickLink,
          menuItemId: ContextMenuEvents.MenuID.LINK_ADD_GREY_DOMAIN,
        },
        sampleTab
      );
      expect(TestContextMenuEvents.spyAddNewExpression).toHaveBeenCalledWith(
        "link.cad",
        ListType.GREY,
        "0"
      );
    });
    it("Trigger LINK_ADD_WHITE_DOMAIN", () => {
      ContextMenuEvents.onContextMenuClicked(
        {
          ...sampleClickLink,
          menuItemId: ContextMenuEvents.MenuID.LINK_ADD_WHITE_DOMAIN,
        },
        sampleTab
      );
      expect(TestContextMenuEvents.spyAddNewExpression).toHaveBeenCalledWith(
        "link.cad",
        ListType.WHITE,
        "0"
      );
    });
    it("Trigger LINK_ADD_GREY_SUBS", () => {
      ContextMenuEvents.onContextMenuClicked(
        {
          ...sampleClickLink,
          menuItemId: ContextMenuEvents.MenuID.LINK_ADD_GREY_SUBS,
        },
        sampleTab
      );
      expect(TestContextMenuEvents.spyAddNewExpression).toHaveBeenCalledWith(
        "*.link.cad",
        ListType.GREY,
        "0"
      );
    });
    it("Trigger LINK_ADD_WHITE_SUBS", () => {
      ContextMenuEvents.onContextMenuClicked(
        {
          ...sampleClickLink,
          menuItemId: ContextMenuEvents.MenuID.LINK_ADD_WHITE_SUBS,
        },
        sampleTab
      );
      expect(TestContextMenuEvents.spyAddNewExpression).toHaveBeenCalledWith(
        "*.link.cad",
        ListType.WHITE,
        "0"
      );
    });
    // Add Expression via Page
    it("Trigger PAGE_ADD_GREY_DOMAIN", () => {
      ContextMenuEvents.onContextMenuClicked(
        {
          ...sampleClickPage,
          menuItemId: ContextMenuEvents.MenuID.PAGE_ADD_GREY_DOMAIN,
        },
        sampleTab
      );
      expect(TestContextMenuEvents.spyAddNewExpression).toHaveBeenCalledWith(
        "page.cad",
        ListType.GREY,
        "0"
      );
    });
    it("Trigger PAGE_ADD_WHITE_DOMAIN", () => {
      ContextMenuEvents.onContextMenuClicked(
        {
          ...sampleClickPage,
          menuItemId: ContextMenuEvents.MenuID.PAGE_ADD_WHITE_DOMAIN,
        },
        sampleTab
      );
      expect(TestContextMenuEvents.spyAddNewExpression).toHaveBeenCalledWith(
        "page.cad",
        ListType.WHITE,
        "0"
      );
    });
    it("Trigger PAGE_ADD_GREY_SUBS", () => {
      ContextMenuEvents.onContextMenuClicked(
        {
          ...sampleClickPage,
          menuItemId: ContextMenuEvents.MenuID.PAGE_ADD_GREY_SUBS,
        },
        sampleTab
      );
      expect(TestContextMenuEvents.spyAddNewExpression).toHaveBeenCalledWith(
        "*.page.cad",
        ListType.GREY,
        "0"
      );
    });
    it("Trigger PAGE_ADD_WHITE_SUBS", () => {
      ContextMenuEvents.onContextMenuClicked(
        {
          ...sampleClickPage,
          menuItemId: ContextMenuEvents.MenuID.PAGE_ADD_WHITE_SUBS,
        },
        sampleTab
      );
      expect(TestContextMenuEvents.spyAddNewExpression).toHaveBeenCalledWith(
        "*.page.cad",
        ListType.WHITE,
        "0"
      );
    });
    // Add Expression via Selected Text
    it("Trigger SELECT_ADD_GREY_DOMAIN", () => {
      ContextMenuEvents.onContextMenuClicked(
        {
          ...sampleClickText,
          menuItemId: ContextMenuEvents.MenuID.SELECT_ADD_GREY_DOMAIN,
        },
        sampleTab
      );
      expect(TestContextMenuEvents.spyAddNewExpression).toHaveBeenCalledWith(
        "selectedText",
        ListType.GREY,
        "0"
      );
    });
    it("Trigger SELECT_ADD_WHITE_DOMAIN", () => {
      ContextMenuEvents.onContextMenuClicked(
        {
          ...sampleClickText,
          menuItemId: ContextMenuEvents.MenuID.SELECT_ADD_WHITE_DOMAIN,
        },
        sampleTab
      );
      expect(TestContextMenuEvents.spyAddNewExpression).toHaveBeenCalledWith(
        "selectedText",
        ListType.WHITE,
        "0"
      );
    });
    it("Trigger SELECT_ADD_GREY_SUBS", () => {
      ContextMenuEvents.onContextMenuClicked(
        {
          ...sampleClickText,
          menuItemId: ContextMenuEvents.MenuID.SELECT_ADD_GREY_SUBS,
        },
        sampleTab
      );
      expect(TestContextMenuEvents.spyAddNewExpression).toHaveBeenCalledWith(
        "*.selectedText",
        ListType.GREY,
        "0"
      );
    });
    it("Trigger SELECT_ADD_WHITE_SUBS", () => {
      ContextMenuEvents.onContextMenuClicked(
        {
          ...sampleClickText,
          menuItemId: ContextMenuEvents.MenuID.SELECT_ADD_WHITE_SUBS,
        },
        sampleTab
      );
      expect(TestContextMenuEvents.spyAddNewExpression).toHaveBeenCalledWith(
        "*.selectedText",
        ListType.WHITE,
        "0"
      );
    });
    it("Trigger SELECT_ADD_WHITE_SUBS with multiple comma-separated values", () => {
      ContextMenuEvents.onContextMenuClicked(
        {
          ...sampleClickTextMultiple,
          menuItemId: ContextMenuEvents.MenuID.SELECT_ADD_WHITE_SUBS,
        },
        sampleTab
      );
      expect(TestContextMenuEvents.spyAddNewExpression).toHaveBeenCalledTimes(
        3
      );
    });
    it("Trigger SELECT_ADD_WHITE_SUBS with whitespaces only", () => {
      ContextMenuEvents.onContextMenuClicked(
        {
          ...defaultOnClickData,
          menuItemId: ContextMenuEvents.MenuID.SELECT_ADD_WHITE_SUBS,
          selectionText: "  ",
        },
        sampleTab
      );
      expect(global.browser.i18n.getMessage).toHaveBeenCalledWith(
        "addNewExpressionNotificationFailed"
      );
      expect(spyActions.addExpression).not.toHaveBeenCalled();
    });
    it("routes right-click adds through the addExpression thunk so defaults apply", () => {
      // A selection no other test uses: the reducer dedupes by expression
      // string alone, so a reused one would be skipped as a duplicate.
      ContextMenuEvents.onContextMenuClicked(
        {
          ...defaultOnClickData,
          selectionText: "thunkTest",
          menuItemId: ContextMenuEvents.MenuID.SELECT_ADD_WHITE_SUBS,
        },
        sampleTab
      );
      // The thunk (not the plain UI action) sanitizes the store id, applies
      // the default expression options, and refreshes protection state.
      expect(spyActions.addExpression).toHaveBeenCalledWith(
        expect.objectContaining({
          expression: "*.thunkTest",
          listType: ListType.WHITE,
        })
      );
      expect(spyActions.addExpressionUI).not.toHaveBeenCalled();
      const landed = Object.values(store.getState().lists)
        .flat()
        .filter((e) => e.expression === "*.thunkTest");
      expect(landed).toEqual([
        expect.objectContaining({
          listType: ListType.WHITE,
          // The thunk sanitized the raw tab cookieStoreId ("0") and applied
          // the default expression options; the raw right-click payload
          // carries neither.
          storeId: "default",
          cleanSiteData: expect.any(Array),
        }),
      ]);
      // The success notification must not fire before the dispatch.
      expect(spyActions.addExpression.mock.invocationCallOrder[0]).toBeLessThan(
        global.browser.notifications.create.mock.invocationCallOrder.at(
          -1
        ) as number
      );
    });
    // Issue #370: the same fold the popup applies. Selection strings are
    // unique per test because the shared store's lists persist and the
    // reducer dedupes by expression string alone.
    const listsHolding = (expression: string): string[] => {
      const lists = store.getState().lists;
      return Object.keys(lists).filter((key) =>
        lists[key].some((e) => e.expression === expression)
      );
    };
    it("folds a container tab's right-click add into the default list while per-container lists are off", () => {
      // With the setting off, the default list governs every container,
      // so that is where the rule must land: a raw container key would
      // create a rule the cleanup read path never consults.
      ContextMenuEvents.onContextMenuClicked(
        {
          ...defaultOnClickData,
          selectionText: "foldOff",
          menuItemId: ContextMenuEvents.MenuID.SELECT_ADD_WHITE_SUBS,
        },
        { ...sampleTab, cookieStoreId: "firefox-container-3" }
      );
      expect(spyActions.addExpression).toHaveBeenCalledWith(
        expect.objectContaining({
          expression: "*.foldOff",
          storeId: "default",
        })
      );
      expect(listsHolding("*.foldOff")).toEqual(["default"]);
    });
    it("adds a container tab's right-click add into the container's own list while per-container lists are on", () => {
      TestStore.changeSetting(SettingID.CONTEXTUAL_IDENTITIES, true);
      ContextMenuEvents.onContextMenuClicked(
        {
          ...defaultOnClickData,
          selectionText: "foldOn",
          menuItemId: ContextMenuEvents.MenuID.SELECT_ADD_WHITE_SUBS,
        },
        { ...sampleTab, cookieStoreId: "firefox-container-3" }
      );
      expect(spyActions.addExpression).toHaveBeenCalledWith(
        expect.objectContaining({
          expression: "*.foldOn",
          storeId: "firefox-container-3",
        })
      );
      expect(listsHolding("*.foldOn")).toEqual(["firefox-container-3"]);
    });
    it("Trigger SELECT_ADD_WHITE_SUBS with undefined cookieStoreId (Chrome)", () => {
      ContextMenuEvents.onContextMenuClicked(
        {
          ...sampleClickText,
          menuItemId: ContextMenuEvents.MenuID.SELECT_ADD_WHITE_SUBS,
        },
        { ...sampleTab, cookieStoreId: undefined }
      );
      // A normal Chrome tab has no cookieStoreId; its store is "0" (#478).
      expect(TestContextMenuEvents.spyAddNewExpression).toHaveBeenCalledWith(
        "*.selectedText",
        ListType.WHITE,
        "0"
      );
    });
    // Issue #478: a Chrome tab's keep-list key comes from its real store,
    // so an incognito keep lands in the Private list cleanup checks.
    it("adds an incognito Chrome tab's right-click add into the private list", () => {
      ContextMenuEvents.onContextMenuClicked(
        {
          ...defaultOnClickData,
          selectionText: "chromeIncognito",
          menuItemId: ContextMenuEvents.MenuID.SELECT_ADD_WHITE_SUBS,
        },
        { ...sampleTab, cookieStoreId: undefined, incognito: true }
      );
      expect(spyActions.addExpression).toHaveBeenCalledWith(
        expect.objectContaining({
          expression: "*.chromeIncognito",
          storeId: "private",
        })
      );
      expect(listsHolding("*.chromeIncognito")).toEqual(["private"]);
    });
    it("adds a normal Chrome tab's right-click add into the default list", () => {
      ContextMenuEvents.onContextMenuClicked(
        {
          ...defaultOnClickData,
          selectionText: "chromeNormal",
          menuItemId: ContextMenuEvents.MenuID.SELECT_ADD_WHITE_SUBS,
        },
        { ...sampleTab, cookieStoreId: undefined, incognito: false }
      );
      expect(spyActions.addExpression).toHaveBeenCalledWith(
        expect.objectContaining({
          expression: "*.chromeNormal",
          storeId: "default",
        })
      );
      expect(listsHolding("*.chromeNormal")).toEqual(["default"]);
    });
    it("Trigger SELECT_ADD_WHITE_SUBS with undefined inputs to addNewExpression", () => {
      ContextMenuEvents.onContextMenuClicked(
        {
          ...defaultOnClickData,
          selectionText: undefined,
          menuItemId: ContextMenuEvents.MenuID.SELECT_ADD_WHITE_SUBS,
        },
        { ...sampleTab, cookieStoreId: undefined }
      );
      expect(TestContextMenuEvents.spyAddNewExpression).toHaveBeenCalledWith(
        "*.",
        ListType.WHITE,
        "0"
      );
    });
    it("Trigger Toggle of ACTIVE_MODE", () => {
      ContextMenuEvents.onContextMenuClicked(
        {
          ...defaultOnClickData,
          menuItemId: ContextMenuEvents.MenuID.ACTIVE_MODE,
          checked: true,
          wasChecked: false,
        },
        sampleTab
      );
      expect(spyActions.updateSetting).toHaveBeenCalledWith({
        name: SettingID.ACTIVE_MODE,
        value: true,
      });
    });
    it("Trigger ACTIVE_MODE and both checked and wasChecked was same value (no updateSetting call)", () => {
      ContextMenuEvents.onContextMenuClicked(
        {
          ...defaultOnClickData,
          menuItemId: ContextMenuEvents.MenuID.ACTIVE_MODE,
          checked: true,
          wasChecked: true,
        },
        sampleTab
      );
      expect(spyActions.updateSetting).not.toHaveBeenCalled();
    });
    it("Trigger Open Settings", () => {
      ContextMenuEvents.onContextMenuClicked(
        {
          ...defaultOnClickData,
          menuItemId: ContextMenuEvents.MenuID.SETTINGS,
        },
        sampleTab
      );
      expect(global.browser.tabs.create).toHaveBeenCalledTimes(1);
    });
  });
});
