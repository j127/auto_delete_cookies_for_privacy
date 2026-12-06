/**
 * Part of Auto-Delete Cookies for Privacy, a fork of Cookie AutoDelete.
 * Copyright (c) 2026 j127. Licensed under MIT (see LICENSE).
 */
import {
  CoalescedSessionWrite,
  SESSION_WRITE_DELAY_MS,
} from "@/services/session-write";

const sessionSet = global.browser.storage.session.set;

describe("CoalescedSessionWrite", () => {
  let current: Record<string, string>;
  let write: CoalescedSessionWrite;

  beforeEach(() => {
    vi.useFakeTimers();
    sessionSet.mockResolvedValue(undefined);
    current = { 1: "a.com" };
    write = new CoalescedSessionWrite("cache", () => current);
  });

  afterEach(() => {
    write.cancel();
    vi.useRealTimers();
  });

  it("writes nothing until the delay has passed", () => {
    write.schedule();
    expect(write.pending).toBe(true);
    vi.advanceTimersByTime(SESSION_WRITE_DELAY_MS - 1);
    expect(sessionSet).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(sessionSet).toHaveBeenCalledWith({ cache: { 1: "a.com" } });
    expect(write.pending).toBe(false);
  });

  it("makes one write for many requests, with the value at write time", () => {
    for (let i = 0; i < 250; i++) {
      current = { ...current, [i]: `site${i}.com` };
      write.schedule();
    }
    vi.advanceTimersByTime(SESSION_WRITE_DELAY_MS);
    expect(sessionSet).toHaveBeenCalledTimes(1);
    expect(sessionSet).toHaveBeenCalledWith({ cache: current });
  });

  it("is not put off by a steady stream of requests", () => {
    write.schedule();
    for (let t = 0; t < SESSION_WRITE_DELAY_MS; t += 100) {
      vi.advanceTimersByTime(100);
      write.schedule();
    }
    expect(sessionSet).toHaveBeenCalledTimes(1);
  });

  it("schedules a new write for a request after a write", () => {
    write.schedule();
    vi.advanceTimersByTime(SESSION_WRITE_DELAY_MS);
    current = { 2: "b.com" };
    write.schedule();
    vi.advanceTimersByTime(SESSION_WRITE_DELAY_MS);
    expect(sessionSet).toHaveBeenCalledTimes(2);
    expect(sessionSet).toHaveBeenLastCalledWith({ cache: { 2: "b.com" } });
  });

  it("can use its own delay", () => {
    const slow = new CoalescedSessionWrite("slow", () => 1, 2000);
    slow.schedule();
    vi.advanceTimersByTime(SESSION_WRITE_DELAY_MS);
    expect(sessionSet).not.toHaveBeenCalled();
    vi.advanceTimersByTime(2000);
    expect(sessionSet).toHaveBeenCalledWith({ slow: 1 });
  });

  describe("flush()", () => {
    it("writes a pending value at once and only once", async () => {
      write.schedule();
      await write.flush();
      expect(sessionSet).toHaveBeenCalledTimes(1);
      expect(write.pending).toBe(false);
      vi.advanceTimersByTime(SESSION_WRITE_DELAY_MS);
      expect(sessionSet).toHaveBeenCalledTimes(1);
    });

    it("writes nothing when nothing is pending", async () => {
      await write.flush();
      expect(sessionSet).not.toHaveBeenCalled();
    });

    it("resolves when the write rejects", async () => {
      sessionSet.mockRejectedValue(new Error("quota"));
      write.schedule();
      await expect(write.flush()).resolves.toBeUndefined();
    });
  });

  it("drops a pending write on cancel()", () => {
    write.schedule();
    write.cancel();
    vi.advanceTimersByTime(SESSION_WRITE_DELAY_MS);
    expect(sessionSet).not.toHaveBeenCalled();
  });

  it("survives a browser without storage.session", async () => {
    const storage = global.browser.storage as { session?: unknown };
    const session = storage.session;
    delete storage.session;
    try {
      write.schedule();
      await expect(write.flush()).resolves.toBeUndefined();
    } finally {
      storage.session = session;
    }
  });
});
