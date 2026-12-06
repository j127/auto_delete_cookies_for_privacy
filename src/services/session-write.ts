/**
 * Part of Auto-Delete Cookies for Privacy, a fork of Cookie AutoDelete.
 * Copyright (c) 2026 j127. Licensed under MIT (see LICENSE).
 */

/**
 * Coalesced write-through of an in-memory cache to storage.session.
 *
 * The tab->domain map (TabEvents) and the recently cleaned sites
 * (RecentCleanup) keep a copy in storage.session, so an event page that
 * restarts can read them back. Writing the whole value on every change
 * cost one write per change: 250 tabs opening at once wrote the growing
 * map 250 times, and each write leaves a structured-clone copy of the
 * whole value behind (at least 4 KB, even for a small map) until the next
 * garbage collection. That came to about 5 MB of copies in such a burst,
 * and about 8 MB with the settings page open, which receives every write
 * as a storage.onChanged event. Dropping those writes lowered the burst's
 * peak by about 20 MB.
 *
 * schedule() asks for a write; the write happens once, delayMs
 * (SESSION_WRITE_DELAY_MS unless the constructor is given another) after
 * the first request in a window, with the value as it is then. It is a
 * throttle, not a debounce, so a steady stream of changes cannot put the
 * write off. Safe in MV3 for the same reason as saveToStorage in
 * src/background.ts: every change happens while the background handles an
 * event that has just reset the ~30 s idle timer, so the write lands long
 * before the event page or service worker can be stopped. flush() writes
 * a pending value at once: runtime.onSuspend calls it where the browser
 * announces the stop.
 */
export const SESSION_WRITE_DELAY_MS = 500;

export class CoalescedSessionWrite {
  protected timer: ReturnType<typeof setTimeout> | undefined;

  /**
   * @param key The storage.session key the value is written under.
   * @param value Returns the value to write, read when the write happens.
   * @param delayMs How long after the first request the write happens.
   */
  public constructor(
    protected readonly key: string,
    protected readonly value: () => unknown,
    protected readonly delayMs = SESSION_WRITE_DELAY_MS
  ) {}

  /** Whether a write is waiting. */
  public get pending(): boolean {
    return this.timer !== undefined;
  }

  /** Asks for a write; requests inside one window share it. */
  public schedule(): void {
    if (this.timer !== undefined) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.write();
    }, this.delayMs);
  }

  /** Writes a pending value now. Resolves at once when none is pending. */
  public flush(): Promise<void> {
    if (this.timer === undefined) return Promise.resolve();
    clearTimeout(this.timer);
    this.timer = undefined;
    return this.write();
  }

  /** Drops a pending write without writing; for tests. */
  public cancel(): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
  }

  protected write(): Promise<void> {
    // Promise.resolve guards both a missing storage.session and non-promise
    // returns from test mocks.
    return Promise.resolve(
      browser.storage.session?.set({ [this.key]: this.value() })
    ).then(
      () => undefined,
      () => undefined
    );
  }
}
