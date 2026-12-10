/**
 * Part of Auto-Delete Cookies for Privacy, a fork of Cookie AutoDelete.
 * Copyright (c) 2017-2022 Kenny Do and CAD Team; fork changes (c) 2026 j127.
 * Licensed under MIT (see LICENSE).
 */
import {
  BACKGROUND_STARTED,
  CLEAN_NOW,
  CONNECTION_NAME,
  DISPATCH,
  UPDATE_STATE,
  announceBackgroundStart,
  dispatchBridgeAction,
  handleBridgeConnection,
  runCleanNow,
} from "@/redux/store-bridge";

describe("StoreBridge", () => {
  describe("protocol constants", () => {
    it("should keep the redux-webext wire protocol values", () => {
      // The UI half and any stored user expectations rely on these staying
      // exactly what the redux-webext library used.
      expect(CONNECTION_NAME).toBe("redux-webext");
      expect(DISPATCH).toBe("@@STORE_DISPATCH");
      expect(UPDATE_STATE).toBe("@@STORE_UPDATE_STATE");
    });

    it("should give the start announcement a type of its own (#667)", () => {
      expect(BACKGROUND_STARTED).toBe("@@STORE_BACKGROUND_STARTED");
      expect([CONNECTION_NAME, DISPATCH, UPDATE_STATE]).not.toContain(
        BACKGROUND_STARTED
      );
    });
  });

  describe("runCleanNow() (#700)", () => {
    const summary: CleanupSummary = { cookies: 4, sites: 1, siteSkipped: true };
    // A store whose dispatch runs thunks, like redux-thunk.
    const thunkStore = () =>
      ({
        dispatch: vi.fn((action: any) =>
          typeof action === "function" ? action() : action
        ),
      }) as any;

    it("has a message type of its own", () => {
      expect([
        BACKGROUND_STARTED,
        CONNECTION_NAME,
        DISPATCH,
        UPDATE_STATE,
      ]).not.toContain(CLEAN_NOW);
    });

    it("answers with the summary as soon as the cleanup reports it", async () => {
      let finish: () => void = () => undefined;
      const creator = vi.fn(
        (_options: CleanupProperties, onSummary: (s: CleanupSummary) => void) =>
          () => {
            onSummary(summary);
            // The notifications are still to come.
            return new Promise<void>((resolve) => {
              finish = resolve;
            });
          }
      );
      const answer = runCleanNow(thunkStore(), creator, {
        greyCleanup: false,
        ignoreOpenTabs: false,
        site: { mainDomain: "a.com", storeId: "0" },
      });
      await expect(answer).resolves.toEqual(summary);
      finish();
      expect(creator).toHaveBeenCalledWith(
        {
          greyCleanup: false,
          ignoreOpenTabs: false,
          site: { mainDomain: "a.com", storeId: "0" },
        },
        expect.any(Function)
      );
    });

    it("answers null when the cleanup throws", async () => {
      const creator = vi.fn(() => async () => {
        throw new Error("boom");
      });
      await expect(
        runCleanNow(thunkStore(), creator, { ignoreOpenTabs: true })
      ).resolves.toBeNull();
    });

    it("never passes grey cleanup or a malformed site on", async () => {
      const creator = vi.fn(
        (_options: CleanupProperties, onSummary: (s: CleanupSummary) => void) =>
          () => {
            onSummary(summary);
          }
      );
      await runCleanNow(thunkStore(), creator, {
        greyCleanup: true,
        ignoreOpenTabs: true,
        site: { mainDomain: 1 } as any,
      });
      expect(creator).toHaveBeenCalledWith(
        { greyCleanup: false, ignoreOpenTabs: true },
        expect.any(Function)
      );
    });
  });

  describe("announceBackgroundStart() (#667)", () => {
    it("should send the start announcement to the extension's pages", async () => {
      global.browser.runtime.sendMessage.mockResolvedValue(undefined);
      await announceBackgroundStart();
      expect(global.browser.runtime.sendMessage).toHaveBeenCalledTimes(1);
      expect(global.browser.runtime.sendMessage).toHaveBeenCalledWith({
        type: BACKGROUND_STARTED,
      });
    });

    it("should resolve when no page is open to receive it", async () => {
      global.browser.runtime.sendMessage.mockRejectedValueOnce(
        new Error(
          "Could not establish connection. Receiving end does not exist."
        )
      );
      await expect(announceBackgroundStart()).resolves.toBeUndefined();
    });

    it("should resolve when sending throws at once", async () => {
      global.browser.runtime.sendMessage.mockImplementationOnce(() => {
        throw new Error("Extension context invalidated.");
      });
      await expect(announceBackgroundStart()).resolves.toBeUndefined();
    });
  });

  describe("dispatchBridgeAction()", () => {
    const makeStore = () =>
      ({
        dispatch: jest.fn(),
        getState: jest.fn(),
        subscribe: jest.fn(),
      }) as any;

    it("should call the creator with undefined when the action has no fields besides type", () => {
      const store = makeStore();
      const creator = jest.fn().mockReturnValue({ type: "MAPPED" });
      dispatchBridgeAction(store, { TEST: creator }, { type: "TEST" });
      expect(creator).toHaveBeenCalledWith(undefined);
      expect(store.dispatch).toHaveBeenCalledWith({ type: "MAPPED" });
    });

    it("should call the creator with the payload when present", () => {
      const store = makeStore();
      const creator = jest.fn().mockReturnValue({ type: "MAPPED" });
      dispatchBridgeAction(
        store,
        { TEST: creator },
        { type: "TEST", payload: { a: 1 } }
      );
      expect(creator).toHaveBeenCalledWith({ a: 1 });
    });

    it("should call the creator with an empty object when other fields exist but payload is absent", () => {
      // The redux-webext quirk: extra fields force `payload = {}` instead of
      // undefined. Load-bearing for cookieCleanupUI/updateSetting.
      const store = makeStore();
      const creator = jest.fn().mockReturnValue({ type: "MAPPED" });
      dispatchBridgeAction(store, { TEST: creator }, {
        type: "TEST",
        meta: true,
      } as any);
      expect(creator).toHaveBeenCalledWith({});
    });

    it("should log an error and not dispatch for unmapped action types", () => {
      const store = makeStore();
      const consoleError = jest
        .spyOn(console, "error")
        .mockImplementation(() => undefined);
      dispatchBridgeAction(store, {}, { type: "NOPE" });
      expect(store.dispatch).not.toHaveBeenCalled();
      expect(consoleError).toHaveBeenCalled();
      consoleError.mockRestore();
    });

    it("should pass an array payload through unchanged for the batch add", () => {
      // ADD_EXPRESSIONS (#437) is the first action whose payload is an
      // array; the bridge must hand it over as is, neither spread nor wrapped.
      const store = makeStore();
      const creator = jest.fn().mockReturnValue({ type: "MAPPED" });
      const payload = [{ expression: "a.com" }, { expression: "b.com" }];
      dispatchBridgeAction(
        store,
        { ADD_EXPRESSIONS: creator },
        { type: "ADD_EXPRESSIONS", payload }
      );
      expect(creator).toHaveBeenCalledWith(payload);
      expect(creator.mock.calls[0][0]).toBe(payload);
    });
  });

  describe("handleBridgeConnection()", () => {
    const makePort = () => {
      const disconnectListeners: (() => void)[] = [];
      return {
        name: CONNECTION_NAME,
        postMessage: jest.fn(),
        onDisconnect: {
          addListener: (l: () => void) => disconnectListeners.push(l),
        },
        triggerDisconnect: () => disconnectListeners.forEach((l) => l()),
      };
    };

    const makeStore = (state: any) => {
      const subscribers: (() => void)[] = [];
      const unsubscribe = jest.fn();
      return {
        store: {
          getState: () => state,
          subscribe: (l: () => void) => {
            subscribers.push(l);
            return unsubscribe;
          },
          dispatch: jest.fn(),
        } as any,
        emitChange: () => subscribers.forEach((l) => l()),
        unsubscribe,
      };
    };

    it("should push the current state immediately on connect", () => {
      const { store } = makeStore({ v: 1 });
      const port = makePort();
      handleBridgeConnection(store, port as any);
      expect(port.postMessage).toHaveBeenCalledWith({
        type: UPDATE_STATE,
        data: { v: 1 },
      });
    });

    it("should push a snapshot on every store change", () => {
      const { store, emitChange } = makeStore({ v: 1 });
      const port = makePort();
      handleBridgeConnection(store, port as any);
      emitChange();
      expect(port.postMessage).toHaveBeenCalledTimes(2);
    });

    it("should unsubscribe when the port disconnects", () => {
      const { store, unsubscribe } = makeStore({ v: 1 });
      const port = makePort();
      handleBridgeConnection(store, port as any);
      port.triggerDisconnect();
      expect(unsubscribe).toHaveBeenCalled();
    });

    it("should survive postMessage throwing on a closing port", () => {
      const { store, emitChange } = makeStore({ v: 1 });
      const port = makePort();
      port.postMessage.mockImplementation(() => {
        throw new Error("Attempting to use a disconnected port object");
      });
      handleBridgeConnection(store, port as any);
      expect(() => emitChange()).not.toThrow();
    });

    it("should unsubscribe a port that was closed before it connected (#667)", () => {
      // The browser never reports that disconnect: the failed push must
      // stop the store from pushing to the dead port.
      const { store, unsubscribe } = makeStore({ v: 1 });
      const port = makePort();
      port.postMessage.mockImplementation(() => {
        throw new Error("Attempt to postMessage on disconnected port");
      });
      handleBridgeConnection(store, port as any);
      expect(unsubscribe).toHaveBeenCalled();
    });

    it("should stay subscribed while pushes go through", () => {
      const { store, emitChange, unsubscribe } = makeStore({ v: 1 });
      const port = makePort();
      handleBridgeConnection(store, port as any);
      emitChange();
      expect(unsubscribe).not.toHaveBeenCalled();
    });
  });
});
