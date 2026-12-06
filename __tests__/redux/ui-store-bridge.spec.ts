/**
 * @jest-environment jsdom
 */
import { initialState } from "@/redux/state";
import {
  BACKGROUND_STARTED,
  CONNECTION_NAME,
  DISPATCH,
  UPDATE_STATE,
} from "@/redux/store-bridge";
import { createUIStore, onBackgroundStarted } from "@/redux/ui-store-bridge";

type FakePort = {
  name: string;
  onMessage: { addListener: jest.Mock };
  onDisconnect: { addListener: jest.Mock };
  postMessage: jest.Mock;
  disconnect: jest.Mock;
  pushMessage: (msg: unknown) => void;
  triggerDisconnect: () => void;
};

const makePort = (name: string): FakePort => {
  const messageListeners: ((msg: unknown) => void)[] = [];
  const disconnectListeners: (() => void)[] = [];
  return {
    name,
    onMessage: {
      addListener: jest.fn((listener: (msg: unknown) => void) => {
        messageListeners.push(listener);
      }),
    },
    onDisconnect: {
      addListener: jest.fn((listener: () => void) => {
        disconnectListeners.push(listener);
      }),
    },
    postMessage: jest.fn(),
    disconnect: jest.fn(),
    pushMessage: (msg) => messageListeners.forEach((l) => l(msg)),
    triggerDisconnect: () => disconnectListeners.forEach((l) => l()),
  };
};

const stateA: State = { ...initialState, cookieDeletedCounterTotal: 1 };
const stateB: State = { ...initialState, cookieDeletedCounterTotal: 2 };

type RuntimeListener = (msg: unknown) => unknown;

/** The runtime.onMessage listeners registered since the last mock clear. */
const runtimeListeners = (): RuntimeListener[] =>
  global.browser.runtime.onMessage.addListener.mock.calls.map(
    (call) => call[0] as RuntimeListener
  );

/** Delivers a runtime message to every listener, as the browser would. */
const deliver = (msg: unknown): unknown[] =>
  runtimeListeners().map((listener) => listener(msg));

const announceStart = () => deliver({ type: BACKGROUND_STARTED });

describe("createUIStore()", () => {
  let ports: FakePort[];
  // The page events each store listens to, captured instead of registered:
  // jsdom keeps one document per file, and stores from earlier tests would
  // otherwise answer this test's events too.
  let pageListeners: { type: string; listener: () => void }[];

  const firePageEvent = (type: string) =>
    pageListeners
      .filter((entry) => entry.type === type)
      .forEach((entry) => entry.listener());

  const setVisibility = (visibilityState: DocumentVisibilityState) =>
    jest
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue(visibilityState);

  /** A store that received stateA over its first port. */
  const connectedStore = async () => {
    const promise = createUIStore();
    ports[0].pushMessage({ type: UPDATE_STATE, data: stateA });
    return promise;
  };

  beforeEach(() => {
    ports = [];
    pageListeners = [];
    global.browser.runtime.connect.mockImplementation(
      (connectInfo: { name: string }) => {
        const port = makePort(connectInfo.name);
        ports.push(port);
        return port;
      }
    );
    global.browser.runtime.sendMessage.mockResolvedValue(undefined);
    const capture = (type: string, listener: unknown) => {
      pageListeners.push({ type, listener: listener as () => void });
    };
    jest.spyOn(document, "addEventListener").mockImplementation(capture);
    jest.spyOn(window, "addEventListener").mockImplementation(capture);
    setVisibility("visible");
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it("should open a port with the redux-webext name and request the state once", () => {
    createUIStore();
    expect(global.browser.runtime.connect).toHaveBeenCalledWith({
      name: CONNECTION_NAME,
    });
    expect(global.browser.runtime.sendMessage).toHaveBeenCalledWith({
      type: UPDATE_STATE,
    });
    expect(ports[0].onMessage.addListener).toHaveBeenCalledTimes(1);
    expect(ports[0].onDisconnect.addListener).toHaveBeenCalledTimes(1);
  });

  it("should resolve once the port pushes the first state snapshot", async () => {
    const promise = createUIStore();
    ports[0].pushMessage({ type: UPDATE_STATE, data: stateA });
    const store = await promise;
    expect(store.getState()).toBe(stateA);
  });

  it("should resolve from the one-shot response when the port stays silent", async () => {
    global.browser.runtime.sendMessage.mockResolvedValue(stateA);
    const store = await createUIStore();
    expect(store.getState()).toBe(stateA);
  });

  it("should ignore malformed and unrelated port messages", async () => {
    const promise = createUIStore();
    ports[0].pushMessage(null);
    ports[0].pushMessage({ type: "SOMETHING_ELSE", data: stateB });
    ports[0].pushMessage({ type: UPDATE_STATE, data: stateA });
    const store = await promise;
    expect(store.getState()).toBe(stateA);
  });

  it("should apply a late one-shot response as a regular update", async () => {
    global.browser.runtime.sendMessage.mockResolvedValue(stateB);
    const promise = createUIStore();
    ports[0].pushMessage({ type: UPDATE_STATE, data: stateA });
    const store = await promise;
    expect(store.getState()).toBe(stateB);
  });

  it("should notify subscribers and update state on later snapshots", async () => {
    const promise = createUIStore();
    ports[0].pushMessage({ type: UPDATE_STATE, data: stateA });
    const store = await promise;
    const listener = jest.fn();
    store.subscribe(listener);
    ports[0].pushMessage({ type: UPDATE_STATE, data: stateB });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.getState()).toBe(stateB);
  });

  it("should stop notifying a listener after unsubscribe", async () => {
    const promise = createUIStore();
    ports[0].pushMessage({ type: UPDATE_STATE, data: stateA });
    const store = await promise;
    const listener = jest.fn();
    const unsubscribe = store.subscribe(listener);
    unsubscribe();
    ports[0].pushMessage({ type: UPDATE_STATE, data: stateB });
    expect(listener).not.toHaveBeenCalled();
    // State still tracks the latest snapshot.
    expect(store.getState()).toBe(stateB);
  });

  it("should send dispatched actions as one-shot DISPATCH messages", async () => {
    const promise = createUIStore();
    ports[0].pushMessage({ type: UPDATE_STATE, data: stateA });
    const store = await promise;
    store.dispatch({
      payload: { greyCleanup: false, ignoreOpenTabs: false },
      type: "COOKIE_CLEANUP",
    });
    expect(global.browser.runtime.sendMessage).toHaveBeenCalledWith({
      type: DISPATCH,
      action: {
        payload: { greyCleanup: false, ignoreOpenTabs: false },
        type: "COOKIE_CLEANUP",
      },
    });
  });

  it("should swallow sendMessage failures from the initial request and dispatch", async () => {
    global.browser.runtime.sendMessage.mockRejectedValue(
      new Error("Could not establish connection")
    );
    const promise = createUIStore();
    ports[0].pushMessage({ type: UPDATE_STATE, data: stateA });
    const store = await promise;
    expect(() => store.dispatch({ type: "RESET_ALL" })).not.toThrow();
    // Flush the rejected promises; an unhandled rejection would fail here.
    await Promise.resolve();
    await Promise.resolve();
    expect(store.getState()).toBe(stateA);
  });

  describe("after the background stops (#667)", () => {
    it("should not reconnect when the port disconnects, however long the page waits", async () => {
      await connectedStore();
      jest.useFakeTimers();
      ports[0].triggerDisconnect();
      // Firefox stops an idle background about 30 s after its last event,
      // and a reconnect would start a new one at once.
      jest.advanceTimersByTime(10 * 60 * 1000);
      expect(ports).toHaveLength(1);
      expect(global.browser.runtime.connect).toHaveBeenCalledTimes(1);
    });

    it("should keep the last state while the port is closed", async () => {
      const store = await connectedStore();
      ports[0].triggerDisconnect();
      expect(store.getState()).toBe(stateA);
    });

    it("should reconnect when a background start announces itself, and take the state it pushes", async () => {
      const store = await connectedStore();
      const listener = jest.fn();
      store.subscribe(listener);
      ports[0].triggerDisconnect();

      announceStart();
      expect(ports).toHaveLength(2);
      expect(ports[1].name).toBe(CONNECTION_NAME);

      // The new port revives the push channel.
      ports[1].pushMessage({ type: UPDATE_STATE, data: stateB });
      expect(store.getState()).toBe(stateB);
      expect(listener).toHaveBeenCalledTimes(1);
    });

    it("should replace a port that is still open when a start is announced", async () => {
      // The port may belong to the background that just stopped, its
      // disconnect still on the way.
      await connectedStore();
      announceStart();
      expect(ports).toHaveLength(2);
      expect(ports[0].disconnect).toHaveBeenCalledTimes(1);
    });

    it("should keep the new port when the replaced one reports its disconnect late", async () => {
      const store = await connectedStore();
      announceStart();
      ports[0].triggerDisconnect();
      // The page still counts ports[1] as open: a dispatch opens no third.
      store.dispatch({ type: "RESET_ALL" });
      expect(ports).toHaveLength(2);
    });

    it("should survive a replaced port that throws on disconnect", async () => {
      await connectedStore();
      ports[0].disconnect.mockImplementation(() => {
        throw new Error("Attempt to disconnect a closed port");
      });
      expect(() => announceStart()).not.toThrow();
      expect(ports).toHaveLength(2);
    });

    it("should ignore other runtime messages and never reply to them", async () => {
      await connectedStore();
      ports[0].triggerDisconnect();
      // Other UI pages' requests reach this page's listener too; the
      // background answers them.
      const replies = [
        ...deliver({ type: DISPATCH, action: { type: "RESET_ALL" } }),
        ...deliver({ type: UPDATE_STATE }),
        ...deliver(null),
        ...deliver("text"),
      ];
      expect(replies.every((reply) => reply === undefined)).toBe(true);
      expect(announceStart()).toEqual([undefined]);
      expect(ports).toHaveLength(2);
    });

    it("should reconnect on the next dispatch", async () => {
      const store = await connectedStore();
      ports[0].triggerDisconnect();
      store.dispatch({ type: "RESET_ALL" });
      expect(ports).toHaveLength(2);
      expect(global.browser.runtime.sendMessage).toHaveBeenCalledWith({
        type: DISPATCH,
        action: { type: "RESET_ALL" },
      });
    });

    it("should not open another port on a dispatch while one is open", async () => {
      const store = await connectedStore();
      store.dispatch({ type: "RESET_ALL" });
      store.dispatch({ type: "RESET_ALL" });
      expect(ports).toHaveLength(1);
    });

    it("should reconnect when the page is shown again", async () => {
      await connectedStore();
      ports[0].triggerDisconnect();
      setVisibility("hidden");
      firePageEvent("visibilitychange");
      expect(ports).toHaveLength(1);

      setVisibility("visible");
      firePageEvent("visibilitychange");
      expect(ports).toHaveLength(2);
    });

    it("should reconnect when the page comes back from the back-forward cache", async () => {
      await connectedStore();
      ports[0].triggerDisconnect();
      firePageEvent("pageshow");
      expect(ports).toHaveLength(2);
    });

    it("should not open another port when the page is shown while one is open", async () => {
      await connectedStore();
      firePageEvent("visibilitychange");
      firePageEvent("pageshow");
      expect(ports).toHaveLength(1);
    });
  });
});

describe("onBackgroundStarted()", () => {
  it("should call the listener for each start announcement only", () => {
    const listener = jest.fn();
    onBackgroundStarted(listener);
    deliver({ type: UPDATE_STATE });
    deliver(undefined);
    expect(listener).not.toHaveBeenCalled();
    announceStart();
    announceStart();
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("should stop listening when its remover is called", () => {
    const remove = onBackgroundStarted(jest.fn());
    const registered = runtimeListeners()[0];
    remove();
    expect(
      global.browser.runtime.onMessage.removeListener
    ).toHaveBeenCalledWith(registered);
  });
});
