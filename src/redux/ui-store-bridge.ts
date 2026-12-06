/**
 * Part of Auto-Delete Cookies for Privacy, a fork of Cookie AutoDelete.
 * Copyright (c) 2017-2022 Kenny Do and CAD Team; fork changes (c) 2026 j127.
 * Licensed under MIT (see LICENSE).
 */

import {
  BACKGROUND_STARTED,
  CONNECTION_NAME,
  DISPATCH,
  UPDATE_STATE,
} from "./store-bridge";

/**
 * UI half of the store bridge (popup and settings pages). Drop-in for
 * redux-webext's createUIStore: resolves to a Redux-store-shaped object once
 * the first state snapshot arrives.
 *
 * Unlike redux-webext, the port RECONNECTS after a disconnect. In Manifest
 * V3 the background service worker idles out after ~30s without events; when
 * it dies, every port closes and a long-lived settings tab would otherwise
 * freeze on stale state forever. Reconnecting both revives the push channel
 * and wakes the service worker.
 *
 * But not as soon as the port closes (#667): Firefox stops an idle event
 * page after about 30 seconds even while a page holds its port, and an
 * immediate reconnect started a new background each time, so an open
 * settings page or popup restarted it every 30 seconds. The page now
 * reconnects lazily, without a timer:
 * - when a background start announces itself (BACKGROUND_STARTED). The
 *   store changes only while the background runs, and each run announces
 *   itself, so this alone keeps the page current: the new port pushes the
 *   whole state at once;
 * - on the page's own next dispatch, which wakes the background anyway;
 * - when the page is shown again, in case it missed an announcement (a
 *   page restored from the back-forward cache, whose port the browser
 *   closed). Not on focus: a visible page holding no port has missed
 *   nothing, and focus moves between the page and the browser's own
 *   toolbar without the page ever being hidden.
 */

type UIStore = {
  subscribe: (listener: () => void) => () => void;
  dispatch: (action: { type: string; payload?: unknown }) => void;
  getState: () => State;
};

/**
 * Calls listener each time a background start announces itself
 * (BACKGROUND_STARTED, see store-bridge.ts), and returns the function that
 * stops listening. The popup's cookie port reconnects on it too.
 */
export const onBackgroundStarted = (listener: () => void): (() => void) => {
  const onMessage = (msg: unknown): undefined => {
    if ((msg as { type?: unknown } | null)?.type === BACKGROUND_STARTED) {
      listener();
    }
    // No reply: the other UI pages' requests are the background's to answer.
    return undefined;
  };
  browser.runtime.onMessage.addListener(onMessage);
  return () => browser.runtime.onMessage.removeListener(onMessage);
};

export function createUIStore(): Promise<UIStore> {
  let state: State | undefined;
  let listeners: (() => void)[] = [];
  // The open port, or undefined while the background is stopped.
  let port: browser.runtime.Port | undefined;

  const notify = () => listeners.forEach((l) => l());

  return new Promise((resolve) => {
    let resolved = false;

    const onState = (data: State) => {
      state = data;
      if (!resolved) {
        resolved = true;
        resolve({
          subscribe(listener: () => void) {
            listeners.push(listener);
            return () => {
              listeners = listeners.filter((l) => l !== listener);
            };
          },
          dispatch(action) {
            // The change comes back over the port, so open it again if the
            // background stopped since (#667).
            ensureConnected();
            // The response (if any) is irrelevant; sending the message also
            // wakes the service worker if it was suspended.
            Promise.resolve(
              browser.runtime.sendMessage({ type: DISPATCH, action })
            ).catch(() => undefined);
          },
          getState() {
            return state as State;
          },
        });
      } else {
        notify();
      }
    };

    /**
     * Opens a new port, closing the one held before. A start announcement
     * always reconnects: the port held then may belong to the background
     * that just stopped, its disconnect still on the way.
     */
    const connect = () => {
      const previous = port;
      port = undefined;
      try {
        previous?.disconnect();
      } catch {
        // Already closed.
      }
      const current = browser.runtime.connect({ name: CONNECTION_NAME });
      port = current;
      current.onMessage.addListener((msg: any) => {
        if (msg && msg.type === UPDATE_STATE) onState(msg.data as State);
      });
      current.onDisconnect.addListener(() => {
        // Either the page is going away (harmless) or the service worker
        // idled out and must be reconnected to. Not here, though: that
        // would start a new background at once (#667). The next start's
        // announcement, a dispatch or the page being shown again does it.
        if (port === current) port = undefined;
      });
    };

    const ensureConnected = () => {
      if (!port) connect();
    };

    onBackgroundStarted(connect);

    if (typeof document !== "undefined") {
      const onShown = () => {
        if (document.visibilityState === "visible") ensureConnected();
      };
      document.addEventListener("visibilitychange", onShown);
      window.addEventListener("pageshow", onShown);
    }

    // Belt and suspenders: the connection push should arrive first, but a
    // one-shot request also covers any port/message ordering surprises.
    Promise.resolve(browser.runtime.sendMessage({ type: UPDATE_STATE }))
      .then((res) => {
        if (res) onState(res as State);
      })
      .catch(() => undefined);

    connect();
  });
}
