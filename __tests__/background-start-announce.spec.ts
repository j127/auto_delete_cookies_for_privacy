/**
 * Part of Auto-Delete Cookies for Privacy, a fork of Cookie AutoDelete.
 * Copyright (c) 2026 j127. Licensed under MIT (see LICENSE).
 */

/**
 * Each background start tells open settings pages and popups that it runs
 * (#667). They no longer reconnect their ports as soon as the browser
 * stops an idle background, which started a new one every 30 seconds;
 * they wait for this announcement instead, so it must come once per
 * start, after init, when a port opened in answer finds the store ready.
 */
import { initialState } from "@/redux/state";
import { BACKGROUND_STARTED } from "@/redux/store-bridge";

const menuInit = vi.hoisted(() => vi.fn(async () => undefined));

vi.mock("@/init-globals", () => ({}));
vi.mock("@/services/tab-events", () => ({
  default: {
    flushSessionWrite: vi.fn(async () => undefined),
    hydrateFromSession: vi.fn(async () => undefined),
  },
}));
vi.mock("@/services/recent-cleanup", () => ({
  default: {
    flushSessionWrite: vi.fn(async () => undefined),
    hydrateFromSession: vi.fn(async () => undefined),
  },
}));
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
  paintToolbarOncePerSession: vi.fn(async () => false),
  repaintChangedTabs: vi.fn(async () => undefined),
  setGlobalIcon: vi.fn(async () => undefined),
}));
vi.mock("@/services/context-menu-events", () => ({
  default: {
    MenuID: {},
    menuInit,
    updateMenuItemCheckbox: vi.fn(),
  },
}));

const listen = () => ({ addListener: vi.fn() });
const b = global.browser as any;
b.runtime.onInstalled = listen();
b.runtime.onStartup = listen();
b.runtime.onMessage = listen();
b.runtime.onSuspend = listen();
b.windows.onCreated = listen();
b.windows.onRemoved = listen();

global.browser.storage.local.get.mockResolvedValue({
  state: JSON.stringify(initialState),
} as never);
global.browser.windows.getAll.mockResolvedValue([] as never);
global.browser.runtime.getManifest.mockReturnValue({
  version: "2.1.1",
} as never);
// As with no extension page open: the browser rejects the announcement.
global.browser.runtime.sendMessage.mockRejectedValue(
  new Error("Could not establish connection. Receiving end does not exist.")
);

const announcements = () =>
  global.browser.runtime.sendMessage.mock.calls.filter(
    ([msg]) => (msg as { type?: string })?.type === BACKGROUND_STARTED
  );

const unhandled: unknown[] = [];
const onUnhandled = (reason: unknown) => unhandled.push(reason);
process.on("unhandledRejection", onUnhandled);

await import("@/background");
await vi.waitFor(() => expect(announcements()).toHaveLength(1));
// Recorded before the tests run: clearMocks empties the call lists before
// each test.
const announcementCalls = announcements();
const announceOrder =
  global.browser.runtime.sendMessage.mock.invocationCallOrder[
    global.browser.runtime.sendMessage.mock.calls.findIndex(
      ([msg]) => (msg as { type?: string })?.type === BACKGROUND_STARTED
    )
  ];
const lastInitStepOrder = menuInit.mock.invocationCallOrder[0];
// Let a rejected announcement surface, if anything left it unhandled.
await new Promise((resolve) => setTimeout(resolve, 0));
process.off("unhandledRejection", onUnhandled);

describe("background: the start announcement (#667)", () => {
  it("is sent once per start, as a message of its own", () => {
    expect(announcementCalls).toEqual([[{ type: BACKGROUND_STARTED }]]);
  });

  it("comes after init, so a page reconnecting in answer finds the store ready", () => {
    expect(lastInitStepOrder).toBeDefined();
    expect(announceOrder).toBeGreaterThan(lastInitStepOrder);
  });

  it("leaves no unhandled rejection when no page is open to receive it", () => {
    expect(unhandled).toEqual([]);
  });
});
