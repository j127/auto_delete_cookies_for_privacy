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

import { SettingID, SiteDataType } from "@/typings/enums";
import { browserCapabilities } from "./browser-capabilities";
import StoreUser from "./store-user";
import { validateSettings } from "@/redux/actions";
import {
  adcpLog,
  siteDataToBrowser,
  siteDataToRemovalTypes,
  SITEDATATYPES,
} from "./libs";
import { repaintChangedTabs, setGlobalIcon } from "./browser-action-service";
import ContextMenuEvents from "./context-menu-events";
import PauseService, { RESUME_NEVER } from "./pause-service";
import { ReduxConstants } from "@/typings/redux-constants";

export default class SettingService extends StoreUser {
  public static init(): void {
    SettingService.current = StoreUser.store.getState().settings;
    // background.init repaints every tab right after this, so the next
    // store change only has to repaint what it alters (#644). That paint
    // now runs once per browser session (paintToolbarOncePerSession): on a
    // wake-up the toolbar still shows what the last background painted,
    // and that was this same state, read back from storage, since every
    // store change repainted what it altered before saving. So paintedFor
    // is this state either way.
    SettingService.paintedFor = StoreUser.store.getState();
    SettingService.isInitialized = true;
  }

  public static async onSettingsChange(): Promise<void> {
    if (!SettingService.isInitialized) {
      SettingService.init();
    }
    const previous = SettingService.current;
    SettingService.current = StoreUser.store.getState().settings;
    // Read before the first await: the flag is only up for the synchronous
    // dispatch that applies a change from another device (#587).
    const fromSync = SettingService.applyingSyncedChange;

    // BrowsingData Settings Check
    for (const siteData of SITEDATATYPES) {
      const sd = `${siteDataToBrowser(siteData)}Cleanup`;
      if (
        (previous[sd] === undefined || !previous[sd].value) &&
        SettingService.current[sd].value
      ) {
        // Migration Check to prevent LocalStorage from being cleaned again.
        // Only if migrating from 3.4.0 to 3.5.1+
        if (
          siteData === SiteDataType.LOCALSTORAGE &&
          previous[SettingID.CLEANUP_LOCALSTORAGE_OLD] !== undefined &&
          previous[SettingID.CLEANUP_LOCALSTORAGE_OLD].value
        ) {
          continue;
        }
        // The since-zero wipe is OPT-IN (the setting defaults off since
        // the Firefox port) and the settings UI confirms each enable
        // while it is on — never an implicit global erase (audit bug 14).
        // A site-data type switched on by another device through sync
        // (#587) never wipes here: nobody confirmed it on this device.
        if (
          fromSync ||
          SettingService.getCurrent(SettingID.SITEDATA_EMPTY_ON_ENABLE) !== true
        ) {
          adcpLog(
            {
              msg: `${siteData} setting activated, but Empty Site Data on Enable is off. Existing site data kept.`,
              type: "info",
            },
            SettingService.getCurrent(SettingID.DEBUG_MODE) as boolean
          );
          continue;
        }
        // Cache is excluded from per-domain cleanup on Firefox (not
        // host-scopable), so a global cache wipe on enable makes no
        // sense there either — the toggle is hidden; this guards the
        // settings-import path.
        if (
          siteData === SiteDataType.CACHE &&
          !browserCapabilities.cacheHostScopable
        ) {
          continue;
        }
        // On Firefox, `since` is ignored for these data types — the
        // outcome (erase everything) is the same on both browsers.
        await browser.browsingData.remove(
          { since: 0 },
          siteDataToRemovalTypes(siteData)
        );
        adcpLog(
          {
            msg: `${siteData} setting activated.  All previous ${siteData} has been cleared for a clean slate.`,
            type: "info",
          },
          SettingService.getCurrent(SettingID.DEBUG_MODE) as boolean
        );
      }
    }

    // Active Mode (Automatic Cleanup) changes
    if (SettingService.hasNewValue(previous, SettingID.ACTIVE_MODE)) {
      const active = SettingService.getCurrent(
        SettingID.ACTIVE_MODE
      ) as boolean;
      if (!active) {
        await browser.alarms.clear("activeModeAlarm");
        // Also drop the persisted pending-cleanup record so a scheduled
        // cleanup can't fire after the user turned Automatic Cleaning off.
        await browser.storage.session?.remove("pendingCleanup");
      }
      if (
        active &&
        SettingService.current[SettingID.RESUME_ACTIVE_MODE] &&
        SettingService.getCurrent(SettingID.RESUME_ACTIVE_MODE) !== RESUME_NEVER
      ) {
        // Turned back on before a pause ended (#555): forget the pause, so
        // its alarm or the next browser start doesn't act on it.
        StoreUser.store.dispatch({
          payload: {
            name: SettingID.RESUME_ACTIVE_MODE,
            value: RESUME_NEVER,
          },
          type: ReduxConstants.UPDATE_SETTING,
        });
      }
      await setGlobalIcon(active);
      // setGlobalIcon just put the plain or the grey icon on every tab, so
      // the next repaint has to cover every tab, not only the ones whose
      // paint changed (#644).
      SettingService.paintedFor = undefined;
      ContextMenuEvents.updateMenuItemCheckbox(
        ContextMenuEvents.MenuID.ACTIVE_MODE,
        active
      );
    }

    // Pause (#555) changes. Compared with ?. because a state saved before
    // the setting existed lacks it until validateSettings() adds it.
    if (
      previous[SettingID.RESUME_ACTIVE_MODE]?.value !==
      SettingService.current[SettingID.RESUME_ACTIVE_MODE]?.value
    ) {
      await PauseService.sync();
    }

    // Context Menu Changes
    if (SettingService.hasNewValue(previous, SettingID.CONTEXT_MENUS)) {
      if (SettingService.getCurrent(SettingID.CONTEXT_MENUS)) {
        await ContextMenuEvents.menuInit();
      } else {
        await ContextMenuEvents.menuClear();
      }
    }

    // Deprecated Setting Adjustments
    // Only for localstorageCleanup <-> localStorageCleanup
    SettingService.updateDeprecatedSetting(
      previous,
      SettingID.CLEANUP_LOCALSTORAGE,
      SettingID.CLEANUP_LOCALSTORAGE_OLD
    );
    SettingService.updateDeprecatedSetting(
      previous,
      SettingID.CLEANUP_LOCALSTORAGE_OLD,
      SettingID.CLEANUP_LOCALSTORAGE
    );

    // The one toolbar repaint for every store change, keep-list changes
    // included: the expression thunks no longer repaint on their own (#438).
    // It repaints only the tabs whose toolbar the change alters, so an
    // activity-log, counter or cache change touches none, and a burst of
    // changes shares one repaint (#644).
    await SettingService.repaintToolbar();

    // Validate Settings Again
    StoreUser.store.dispatch(validateSettings());
  }

  /**
   * Runs the store-change repaint (#644). Repaints run one at a time: a
   * request made while one is queued joins it, and a request made while
   * one runs queues a single repaint behind it, which reads the store as
   * it stands when it starts. Each compares that state with the one the
   * repaint before it painted.
   */
  protected static repaintToolbar(): Promise<void> {
    if (SettingService.queuedRepaint) return SettingService.queuedRepaint;
    const repaint = SettingService.lastRepaint.then(() => {
      SettingService.queuedRepaint = undefined;
      const before = SettingService.paintedFor;
      const state = StoreUser.store.getState();
      SettingService.paintedFor = state;
      return repaintChangedTabs(before, state);
    });
    SettingService.queuedRepaint = repaint;
    // A failed repaint must not stall the ones after it (its callers still
    // see the error). It may have left tabs unpainted, so the next one
    // covers every tab.
    SettingService.lastRepaint = repaint.catch(() => {
      SettingService.paintedFor = undefined;
    });
    return repaint;
  }

  private static getCurrent(s: SettingID): boolean | number | string {
    return SettingService.current[s].value;
  }

  private static hasNewValue(p: MapToSettingObject, s: SettingID): boolean {
    return p[s].value !== SettingService.current[s].value;
  }

  private static updateDeprecatedSetting(
    p: MapToSettingObject,
    a: SettingID,
    b: SettingID
  ): void {
    if (p[a] && SettingService.current[a] && SettingService.hasNewValue(p, a)) {
      StoreUser.store.dispatch({
        payload: {
          name: b,
          value: SettingService.getCurrent(a),
        },
        type: ReduxConstants.UPDATE_SETTING,
      });
    }
  }

  /**
   * Up only while SyncService dispatches a change that came from another
   * device (#587), so onSettingsChange can tell it apart from a local one.
   */
  public static applyingSyncedChange = false;

  protected static current: MapToSettingObject;
  protected static delaySave = false;
  protected static isInitialized = false;
  /**
   * The state the last store-change repaint painted, or undefined when the
   * next one must repaint every tab (#644).
   */
  protected static paintedFor: State | undefined;
  /** A store-change repaint that has not started yet, for others to join. */
  protected static queuedRepaint: Promise<void> | undefined;
  /** The latest store-change repaint; the next one starts after it. */
  protected static lastRepaint: Promise<void> = Promise.resolve();
}
