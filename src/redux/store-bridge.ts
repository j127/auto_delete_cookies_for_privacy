/**
 * Part of Auto-Delete Cookies for Privacy, a fork of Cookie AutoDelete.
 * Copyright (c) 2017-2022 Kenny Do and CAD Team; fork changes (c) 2026 j127.
 * Licensed under MIT (see LICENSE).
 */

import type { AppStore } from "./store";

/**
 * Background half of the store bridge that replaces the redux-webext library
 * (whose listener registration happened too late for a Manifest V3 service
 * worker). The wire protocol is kept identical to redux-webext so the UI
 * side stays a drop-in: the UI holds a long-lived port that receives full
 * state snapshots, and dispatches by sending one-shot runtime messages.
 * The port lasts only as long as one run of the background; the UI opens
 * it again when the next run announces itself (BACKGROUND_STARTED, #667).
 *
 * The actual runtime.onMessage/onConnect listeners live in background.ts so
 * the service worker registers them synchronously at the top level; these
 * helpers only implement the protocol.
 */

export const CONNECTION_NAME = "redux-webext";
export const DISPATCH = "@@STORE_DISPATCH";
export const UPDATE_STATE = "@@STORE_UPDATE_STATE";
/**
 * Not part of the redux-webext protocol (#667). The background sends it to
 * every open extension page once each start has finished init(). Firefox
 * and Chrome stop an idle background after about 30 seconds even while a
 * settings page or popup holds a port, and the pages then wait for this
 * message before they connect again, instead of starting a new background
 * at once (src/redux/ui-store-bridge.ts).
 */
export const BACKGROUND_STARTED = "@@STORE_BACKGROUND_STARTED";

// Loose on purpose: the mapped creators have their own specific payload
// types; this map only cares that they are callables keyed by action type.
export type BackgroundActionsMap = {
  [key: string]: (payload?: any) => any;
};

/**
 * Handle a DISPATCH message from the UI: map the serialized action object to
 * the corresponding background action creator (usually a thunk) and dispatch
 * it. Quirk preserved from redux-webext, and load-bearing for actions like
 * cookieCleanupUI/updateSetting: when the incoming action carries no fields
 * besides `type`, the creator is called with `undefined`, otherwise with
 * `payload` (defaulting to `{}` when other fields exist but payload is
 * absent).
 */
export const dispatchBridgeAction = (
  store: AppStore,
  actions: BackgroundActionsMap,
  action: { type: string; payload?: unknown }
): void => {
  const { type, ...actionData } = action;
  const creator = actions[type];
  if (!creator) {
    // eslint-disable-next-line no-console
    console.error(
      `StoreBridge: no background action mapped for type "${type}".`
    );
    return;
  }
  const { payload = {} } = actionData as { payload?: unknown };
  store.dispatch(creator(Object.keys(actionData).length ? payload : undefined));
};

/**
 * Handle a new UI connection: push the current state immediately (redux-webext
 * made the UI fetch it in a separate message, a startup race we remove here),
 * then push a snapshot on every store change until the port disconnects.
 */
export const handleBridgeConnection = (
  store: AppStore,
  connection: browser.runtime.Port
): void => {
  const push = () => {
    try {
      connection.postMessage({ type: UPDATE_STATE, data: store.getState() });
    } catch {
      // Port closed mid-notify (popup closed / page navigated); the
      // onDisconnect handler below performs the unsubscribe.
      // Unless the port closed before that handler was added: a page that
      // dispatches while the background is stopped opens a port, then
      // replaces it when the start is announced (#667), while this start
      // may still be in init. The browser never reports that disconnect, so
      // the failed push unsubscribes itself.
      unsubscribe();
    }
  };
  const unsubscribe = store.subscribe(push);
  connection.onDisconnect.addListener(() => {
    unsubscribe();
  });
  push();
};

/**
 * Tells open settings pages and popups that a background is running again
 * (BACKGROUND_STARTED), so they reconnect their ports to it. One message
 * per start, whatever woke the background: a store change and a cookie
 * change both happen only while it runs, so a page that reconnects at
 * every start misses neither (the connection pushes the whole state, and
 * the popup's port a cookie recount). With no extension page open the
 * browser rejects the message, which is expected.
 */
export const announceBackgroundStart = async (): Promise<void> => {
  try {
    await browser.runtime.sendMessage({ type: BACKGROUND_STARTED });
  } catch {
    // No page open to receive it ("Receiving end does not exist").
  }
};
