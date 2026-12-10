/**
 * Copyright (c) 2022 CAD Team (https://github.com/Cookie-AutoDelete/Cookie-AutoDelete/graphs/contributors)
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
import { initialState } from "@/redux/state";
// tslint:disable-next-line: import-name
import createStore from "@/redux/store";
import * as BrowserActionService from "@/services/browser-action-service";
import SettingService from "@/services/setting-service";
import StoreUser from "@/services/store-user";
import {
  addActivity,
  addExpression,
  incrementCookieDeletedCounter,
  resetSettings,
  updateSetting,
} from "@/redux/actions";
import { ReduxConstants } from "@/typings/redux-constants";
import ContextMenuEvents from "@/services/context-menu-events";

const spyBrowserActions: JestSpyObject =
  global.generateSpies(BrowserActionService);

class TestContextMenus extends ContextMenuEvents {
  public static isInit(): boolean {
    return ContextMenuEvents.isInitialized;
  }
}

const store = createStore(initialState);
StoreUser.init(store);

class TestStore extends StoreUser {
  public static changeSetting(
    name: SettingID,
    value: string | boolean | number
  ) {
    StoreUser.store.dispatch(updateSetting({ name, value }));
  }

  public static resetSetting() {
    StoreUser.store.dispatch(resetSettings());
  }
}

class TestSettingService extends SettingService {
  public static getIsInitialized() {
    return SettingService.isInitialized;
  }

  public static getTestCurrent() {
    return SettingService.current;
  }

  public static setIsInitialized(value: boolean) {
    SettingService.isInitialized = value;
  }
}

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

describe("SettingService", () => {
  beforeEach(() => {
    when(global.browser.runtime.getManifest)
      .calledWith()
      .mockReturnValue({ version: "0.12.34" });
    when(global.browser.tabs.query)
      .calledWith({ windowType: "normal" })
      .mockResolvedValue([] as never);
    when(global.browser.contextMenus.update)
      .calledWith(expect.anything(), expect.anything())
      .mockResolvedValue(null as never);
  });

  afterEach(() => {
    TestStore.resetSetting();
    // Re-snapshot so the reset doesn't read as a settings transition in the
    // next test. Without this, a test that left a cleanup type off makes the
    // reset-to-defaults (all types on now) look like a fresh enable, and the
    // localStorage old/new mirror dispatches fire a phantom wipe.
    SettingService.init();
  });

  describe("init()", () => {
    it("should fetch settings from store state", () => {
      SettingService.init();
      expect(TestSettingService.getIsInitialized()).toEqual(true);
      expect(TestSettingService.getTestCurrent()).toEqual(
        initialState.settings
      );
    });
  });
  describe("onSettingsChange()", () => {
    when(global.browser.tabs.query)
      .calledWith({ windowType: "normal" })
      .mockResolvedValue([
        defaultTab,
        { ...defaultTab, url: "https://example.com" },
      ] as never);
    it("should init if not yet initialized", async () => {
      TestSettingService.setIsInitialized(false);
      expect(TestSettingService.getIsInitialized()).toEqual(false);
      await SettingService.onSettingsChange();
      expect(TestSettingService.getIsInitialized()).toEqual(true);
    });
    it("should run the toolbar repaint but touch no tab when nothing it shows changed", async () => {
      // #438: this is the one repaint for every store change, keep-list
      // changes included, now that the expression thunks no longer repaint
      // on their own. Since #644 it repaints only the tabs the change
      // alters, here none.
      await SettingService.onSettingsChange();
      expect(spyBrowserActions.repaintChangedTabs).toHaveBeenCalledTimes(1);
      expect(spyBrowserActions.repaintChangedTabs).toHaveBeenCalledWith(
        store.getState(),
        store.getState()
      );
      expect(global.browser.tabs.query).not.toHaveBeenCalled();
    });
    // Site-data types now default ON, so each transition test must first
    // switch its type off (and let onSettingsChange observe that) before the
    // enable it wants to exercise.
    it("should not clean localstorage if migrating from old setting", async () => {
      TestStore.changeSetting(SettingID.CLEANUP_LOCALSTORAGE, false);
      await SettingService.onSettingsChange();
      TestStore.changeSetting(SettingID.CLEANUP_LOCALSTORAGE_OLD, true);
      await SettingService.onSettingsChange();
      TestStore.changeSetting(SettingID.CLEANUP_LOCALSTORAGE, true);
      await SettingService.onSettingsChange();
      expect(global.browser.browsingData.remove).not.toHaveBeenCalled();
    });
    it("should clean that site data if it was recently enabled AND the user opted into the wipe", async () => {
      // The wipe is opt-in since the Firefox port (defaults off).
      TestStore.changeSetting(SettingID.SITEDATA_EMPTY_ON_ENABLE, true);
      await SettingService.onSettingsChange();
      TestStore.changeSetting(SettingID.CLEANUP_CACHE, false);
      await SettingService.onSettingsChange();
      TestStore.changeSetting(SettingID.CLEANUP_CACHE, true);
      await SettingService.onSettingsChange();
      expect(global.browser.browsingData.remove).toHaveBeenCalledTimes(1);
    });
    it("should wipe Cache Storage along with service workers on an opted-in enable", async () => {
      // Chrome files the Cache API under its own key; the service-workers
      // setting covers it (#464), on enable as in per-site cleanup.
      TestStore.changeSetting(SettingID.SITEDATA_EMPTY_ON_ENABLE, true);
      await SettingService.onSettingsChange();
      TestStore.changeSetting(SettingID.CLEANUP_SERVICEWORKERS, false);
      await SettingService.onSettingsChange();
      TestStore.changeSetting(SettingID.CLEANUP_SERVICEWORKERS, true);
      await SettingService.onSettingsChange();
      expect(global.browser.browsingData.remove).toHaveBeenCalledWith(
        { since: 0 },
        { serviceWorkers: true, cacheStorage: true }
      );
    });
    it("should NOT wipe when another device turned the site data on through sync (#587)", async () => {
      // The wipe is confirmed in the settings page of the device that
      // switched the type on; a synced enable was confirmed nowhere here.
      TestStore.changeSetting(SettingID.SITEDATA_EMPTY_ON_ENABLE, true);
      await SettingService.onSettingsChange();
      TestStore.changeSetting(SettingID.CLEANUP_CACHE, false);
      await SettingService.onSettingsChange();
      TestStore.changeSetting(SettingID.CLEANUP_CACHE, true);
      SettingService.applyingSyncedChange = true;
      const pending = SettingService.onSettingsChange();
      SettingService.applyingSyncedChange = false;
      await pending;
      expect(global.browser.browsingData.remove).not.toHaveBeenCalled();
    });
    it("should NOT clean that site data on enable with the default settings (wipe is opt-in)", async () => {
      // No implicit wipe on first run, upgrade, or plain enables: the
      // empty-on-enable setting defaults off (audit bug 14).
      TestStore.changeSetting(SettingID.CLEANUP_CACHE, false);
      await SettingService.onSettingsChange();
      TestStore.changeSetting(SettingID.CLEANUP_CACHE, true);
      await SettingService.onSettingsChange();
      expect(global.browser.browsingData.remove).not.toHaveBeenCalled();
    });
    it("should NOT clean that site data if it was recently enabled and clean site data on enable is false", async () => {
      TestStore.changeSetting(SettingID.CLEANUP_CACHE, false);
      await SettingService.onSettingsChange();
      TestStore.changeSetting(SettingID.SITEDATA_EMPTY_ON_ENABLE, false);
      await SettingService.onSettingsChange();
      TestStore.changeSetting(SettingID.CLEANUP_CACHE, true);
      await SettingService.onSettingsChange();
      expect(global.browser.browsingData.remove).not.toHaveBeenCalled();
    });
    it("should enable global icon if active mode was recently enabled", async () => {
      TestStore.changeSetting(SettingID.ACTIVE_MODE, true);
      await SettingService.onSettingsChange();
      expect(spyBrowserActions.setGlobalIcon).toHaveBeenCalledWith(true);
    });
    it("should make global icon greyscale and clear alarms if active mode was recently disabled", async () => {
      TestStore.changeSetting(SettingID.ACTIVE_MODE, true);
      await SettingService.onSettingsChange();
      TestStore.changeSetting(SettingID.ACTIVE_MODE, false);
      await SettingService.onSettingsChange();
      expect(global.browser.alarms.clear).toHaveBeenCalledTimes(1);
      expect(spyBrowserActions.setGlobalIcon).toHaveBeenCalledWith(false);
    });
    it("should forget a pause when active mode is turned back on (#555)", async () => {
      TestStore.changeSetting(SettingID.RESUME_ACTIVE_MODE, -1);
      await SettingService.onSettingsChange();
      TestStore.changeSetting(SettingID.ACTIVE_MODE, true);
      await SettingService.onSettingsChange();
      expect(
        store.getState().settings[SettingID.RESUME_ACTIVE_MODE].value
      ).toBe(0);
    });
    it("should keep a pause while active mode turns off (#555)", async () => {
      TestStore.changeSetting(SettingID.ACTIVE_MODE, true);
      await SettingService.onSettingsChange();
      TestStore.changeSetting(SettingID.RESUME_ACTIVE_MODE, -1);
      await SettingService.onSettingsChange();
      TestStore.changeSetting(SettingID.ACTIVE_MODE, false);
      await SettingService.onSettingsChange();
      expect(
        store.getState().settings[SettingID.RESUME_ACTIVE_MODE].value
      ).toBe(-1);
    });
    it("should arm the resume alarm when a timed pause starts (#555)", async () => {
      const when = Date.now() + 60 * 60 * 1000;
      TestStore.changeSetting(SettingID.RESUME_ACTIVE_MODE, when);
      await SettingService.onSettingsChange();
      expect(global.browser.alarms.create).toHaveBeenCalledWith(
        "resumeActiveModeAlarm",
        { when }
      );
    });
    it("should clear contextMenus if recently disabled", async () => {
      TestStore.changeSetting(SettingID.CONTEXT_MENUS, false);
      await SettingService.onSettingsChange();
      expect(TestContextMenus.isInit()).toEqual(false);
    });
    it("should init contextMenu items if recently enabled", async () => {
      TestStore.changeSetting(SettingID.CONTEXT_MENUS, false);
      await SettingService.onSettingsChange();
      TestStore.changeSetting(SettingID.CONTEXT_MENUS, true);
      await SettingService.onSettingsChange();
      expect(TestContextMenus.isInit()).toEqual(true);
    });

    // #706: Firefox for Android has no contextMenus API. The menu checkbox
    // update threw there, which stopped the handler before its toolbar
    // repaint on every automatic-deleting toggle.
    describe("without the contextMenus API (Firefox for Android)", () => {
      let jestContextMenus: typeof browser.contextMenus;
      beforeEach(() => {
        jestContextMenus = global.browser.contextMenus;
        global.browser.contextMenus = undefined as any;
      });
      afterEach(() => {
        global.browser.contextMenus = jestContextMenus;
      });

      it("should run to the end when automatic deleting is turned on and off", async () => {
        TestStore.changeSetting(SettingID.ACTIVE_MODE, true);
        await expect(
          SettingService.onSettingsChange()
        ).resolves.toBeUndefined();
        expect(spyBrowserActions.setGlobalIcon).toHaveBeenCalledWith(true);
        expect(spyBrowserActions.repaintChangedTabs).toHaveBeenCalledTimes(1);

        TestStore.changeSetting(SettingID.ACTIVE_MODE, false);
        await expect(
          SettingService.onSettingsChange()
        ).resolves.toBeUndefined();
        expect(spyBrowserActions.setGlobalIcon).toHaveBeenCalledWith(false);
        expect(spyBrowserActions.repaintChangedTabs).toHaveBeenCalledTimes(2);
      });

      it("should run to the end when the context menu setting is turned off", async () => {
        TestStore.changeSetting(SettingID.CONTEXT_MENUS, false);
        await expect(
          SettingService.onSettingsChange()
        ).resolves.toBeUndefined();
        expect(spyBrowserActions.repaintChangedTabs).toHaveBeenCalledTimes(1);
      });
    });
  });

  // #644: every dispatch used to repaint every open tab's toolbar, about
  // four browser calls per tab, twice per cleanup.
  describe("toolbar repaint after store changes", () => {
    const tabAt = (id: number, url: string): browser.tabs.Tab => ({
      ...defaultTab,
      active: id === 1,
      id,
      url,
    });
    const keptTab = tabAt(1, "https://domain.com");
    const keptBackgroundTab = tabAt(2, "https://domain.com/page");
    const otherTab = tabAt(3, "https://example.com");

    const rule = (expression: string, listType: ListType): Expression => ({
      expression,
      listType,
      storeId: "default",
    });

    // The repaint fires its title paints without awaiting them.
    const flushPromises = (): Promise<void> =>
      new Promise((resolve) => setImmediate(resolve));

    const titleOf = (tabId: number): string | undefined =>
      global.browser.action.setTitle.mock.calls
        .filter(([details]) => details.tabId === tabId)
        .map(([details]) => details.title as string)
        .pop();

    const toolbarCalls = () =>
      [
        global.browser.action.getTitle,
        global.browser.action.setTitle,
        global.browser.action.setIcon,
        global.browser.action.setBadgeBackgroundColor,
      ].flatMap((fn) => fn.mock.calls);

    beforeEach(() => {
      when(global.browser.tabs.query)
        .calledWith({ windowType: "normal" })
        .mockResolvedValue([keptTab, keptBackgroundTab, otherTab] as never);
    });

    afterEach(() => {
      store.dispatch({ type: ReduxConstants.RESET_ALL });
    });

    it("should touch no tab for a cleanup's counter and activity-log changes", async () => {
      // The two dispatches of every cleanup that removes something, and a
      // setting the toolbar doesn't show.
      store.dispatch(incrementCookieDeletedCounter(2));
      await SettingService.onSettingsChange();
      store.dispatch(
        addActivity({
          dateTime: "2026-12-04T10:00:00.000Z",
          recentlyCleaned: 2,
          siteDataCleaned: false,
          storeIds: { default: [] },
        })
      );
      await SettingService.onSettingsChange();
      TestStore.changeSetting(SettingID.NOTIFY_DURATION, 4);
      await SettingService.onSettingsChange();
      await flushPromises();
      expect(spyBrowserActions.repaintChangedTabs).toHaveBeenCalledTimes(3);
      expect(global.browser.tabs.query).not.toHaveBeenCalled();
      expect(toolbarCalls()).toEqual([]);
    });

    it("should repaint every open tab of a site kept from the popup, and no other tab", async () => {
      // #263 and #438: the background tab of the kept site follows too.
      store.dispatch(addExpression(rule("domain.com", ListType.WHITE)));
      await SettingService.onSettingsChange();
      await flushPromises();
      expect(titleOf(1)).toContain("[WHITE]");
      expect(titleOf(2)).toContain("[WHITE]");
      expect(toolbarCalls().filter(([details]) => details.tabId === 3)).toEqual(
        []
      );
    });

    it("should share one repaint between the changes of one burst", async () => {
      store.dispatch(addExpression(rule("domain.com", ListType.WHITE)));
      const first = SettingService.onSettingsChange();
      store.dispatch(addExpression(rule("example.com", ListType.GREY)));
      const second = SettingService.onSettingsChange();
      await Promise.all([first, second]);
      await flushPromises();
      expect(global.browser.tabs.query).toHaveBeenCalledTimes(1);
      expect(titleOf(1)).toContain("[WHITE]");
      expect(titleOf(3)).toContain("[GREY]");
    });

    it("should queue one repaint behind a running one for the changes made meanwhile", async () => {
      let releaseQuery: (tabs: browser.tabs.Tab[]) => void = () => undefined;
      global.browser.tabs.query.mockImplementationOnce(
        () =>
          new Promise<browser.tabs.Tab[]>((resolve) => {
            releaseQuery = resolve;
          })
      );
      store.dispatch(addExpression(rule("domain.com", ListType.WHITE)));
      const first = SettingService.onSettingsChange();
      await flushPromises();
      // The first repaint is waiting for its tab list.
      expect(global.browser.tabs.query).toHaveBeenCalledTimes(1);
      store.dispatch(addExpression(rule("example.com", ListType.GREY)));
      const second = SettingService.onSettingsChange();
      store.dispatch(addExpression(rule("other.org", ListType.WHITE)));
      const third = SettingService.onSettingsChange();
      releaseQuery([keptTab, keptBackgroundTab, otherTab]);
      await Promise.all([first, second, third]);
      await flushPromises();
      expect(global.browser.tabs.query).toHaveBeenCalledTimes(2);
      expect(titleOf(1)).toContain("[WHITE]");
      expect(titleOf(3)).toContain("[GREY]");
      // The second repaint compared with what the first one painted, so
      // the domain.com tabs were painted once.
      expect(
        global.browser.action.setTitle.mock.calls.filter(
          ([details]) => details.tabId === 1
        )
      ).toHaveLength(1);
    });

    it("should repaint every tab after automatic cleaning goes off and on again in one burst", async () => {
      // setGlobalIcon puts the plain icon on every tab, so a red tab must be
      // painted red again even though the last state it was painted for
      // was red too.
      TestStore.changeSetting(SettingID.ACTIVE_MODE, true);
      await SettingService.onSettingsChange();
      await flushPromises();
      global.browser.action.setIcon.mockClear();
      TestStore.changeSetting(SettingID.ACTIVE_MODE, false);
      const off = SettingService.onSettingsChange();
      TestStore.changeSetting(SettingID.ACTIVE_MODE, true);
      const on = SettingService.onSettingsChange();
      await Promise.all([off, on]);
      await flushPromises();
      const lastIcon = global.browser.action.setIcon.mock.calls
        .filter(([details]) => details.tabId === 3)
        .map(([details]) => details.path[48])
        .pop();
      expect(lastIcon).toBe("/icons/icon_48_red.png");
    });

    it("should repaint every tab after a repaint failed", async () => {
      global.browser.tabs.query.mockRejectedValueOnce(new Error("boom"));
      store.dispatch(addExpression(rule("domain.com", ListType.WHITE)));
      await expect(SettingService.onSettingsChange()).rejects.toThrow("boom");
      store.dispatch(addExpression(rule("example.com", ListType.GREY)));
      await SettingService.onSettingsChange();
      await flushPromises();
      // The domain.com tabs missed their repaint, so this one covers them.
      expect(titleOf(1)).toContain("[WHITE]");
      expect(titleOf(2)).toContain("[WHITE]");
      expect(titleOf(3)).toContain("[GREY]");
    });
  });
});
