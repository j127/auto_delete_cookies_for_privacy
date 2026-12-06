/**
 * Part of Auto-Delete Cookies for Privacy, a fork of Cookie AutoDelete.
 * Copyright (c) 2026 j127. Licensed under MIT (see LICENSE).
 */

/**
 * What a background start costs on a wake-up after idle suspension: the
 * toolbar paint goes through paintToolbarOncePerSession (which skips it
 * when this browser session was already painted), and the coalesced
 * storage.session copies are written at once when the browser announces
 * the stop (runtime.onSuspend).
 */
import { initialState } from "@/redux/state";
import { SettingID } from "@/typings/enums";

const paintToolbarOncePerSession = vi.hoisted(() => vi.fn(async () => false));
const tabEvents = vi.hoisted(() => ({
  flushSessionWrite: vi.fn(async () => undefined),
  hydrateFromSession: vi.fn(async () => undefined),
}));
const recentCleanup = vi.hoisted(() => ({
  flushSessionWrite: vi.fn(async () => undefined),
  hydrateFromSession: vi.fn(async () => undefined),
}));

vi.mock("@/init-globals", () => ({}));
vi.mock("@/services/tab-events", () => ({ default: tabEvents }));
vi.mock("@/services/recent-cleanup", () => ({ default: recentCleanup }));
vi.mock("@/services/alarm-events", () => ({
  default: {
    ACTIVE_MODE_ALARM: "activeModeAlarm",
    recoverPendingCleanup: vi.fn(async () => undefined),
  },
}));
vi.mock("@/services/contextual-identity-events", () => ({
  default: { init: vi.fn(async () => undefined) },
}));
vi.mock("@/services/permission-service", () => ({
  default: { checkHostPermissions: vi.fn(async () => true) },
}));
vi.mock("@/services/browser-action-service", () => ({
  checkIfProtected: vi.fn(async () => undefined),
  paintToolbarOncePerSession,
  repaintChangedTabs: vi.fn(async () => undefined),
  setGlobalIcon: vi.fn(async () => undefined),
}));
vi.mock("@/services/context-menu-events", () => ({
  default: {
    MenuID: {},
    menuInit: vi.fn(async () => undefined),
    updateMenuItemCheckbox: vi.fn(),
  },
}));

type Listener = (...args: any[]) => any;
const listen = () => ({ addListener: vi.fn() });
const b = global.browser as any;
b.runtime.onInstalled = listen();
b.runtime.onStartup = listen();
b.runtime.onMessage = listen();
b.runtime.onSuspend = listen();
b.windows.onCreated = listen();
b.windows.onRemoved = listen();

global.browser.storage.local.get.mockResolvedValue({
  state: JSON.stringify({
    ...initialState,
    settings: {
      ...initialState.settings,
      [SettingID.ACTIVE_MODE]: { name: SettingID.ACTIVE_MODE, value: false },
    },
  }),
} as never);
global.browser.windows.getAll.mockResolvedValue([] as never);
global.browser.runtime.getManifest.mockReturnValue({
  version: "2.1.1",
} as never);

await import("@/background");
// Recorded before the tests run: clearMocks empties the call lists before
// each test.
const suspendListeners = b.runtime.onSuspend.addListener.mock.calls.map(
  (call: [Listener]) => call[0]
);
await vi.waitFor(() => expect(paintToolbarOncePerSession).toHaveBeenCalled());
const paintCalls = [...paintToolbarOncePerSession.mock.calls] as unknown as [
  State,
][];
const paintOrder = paintToolbarOncePerSession.mock.invocationCallOrder[0];
const hydrateOrders = [
  tabEvents.hydrateFromSession.mock.invocationCallOrder[0],
  recentCleanup.hydrateFromSession.mock.invocationCallOrder[0],
];

describe("background: a start after idle suspension", () => {
  it("paints the toolbar through paintToolbarOncePerSession, with the saved state", () => {
    expect(paintCalls).toHaveLength(1);
    expect(paintCalls[0][0].settings[SettingID.ACTIVE_MODE].value).toBe(false);
  });

  it("restores the session copies before that paint", () => {
    for (const order of hydrateOrders) {
      expect(order).toBeLessThan(paintOrder);
    }
  });

  it("writes both pending session copies when the browser stops it", () => {
    expect(suspendListeners).toHaveLength(1);
    suspendListeners[0]();
    expect(tabEvents.flushSessionWrite).toHaveBeenCalledTimes(1);
    expect(recentCleanup.flushSessionWrite).toHaveBeenCalledTimes(1);
  });
});
