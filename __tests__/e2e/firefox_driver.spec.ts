/**
 * Part of Auto-Delete Cookies for Privacy, a fork of Cookie AutoDelete.
 * Copyright (c) 2026 j127. Licensed under MIT (see LICENSE).
 */

/**
 * Guards the harness's geckodriver ≥0.37.1 contract (the 2026-07-21 CI
 * breakage): system access is granted with the driver-process
 * --allow-system-access flag and the driver binary is pinned, and no
 * *-remote-allow-system-access argument may ride in via capabilities —
 * geckodriver rejects the session with "Argument
 * --remote-allow-system-access can't be set via capabilities".
 *
 * Also guards the download retry added for #398: GitHub's release
 * download returned a 504 once and failed the whole e2e-firefox job,
 * because the binary is fetched once per run before the first spec file.
 *
 * And guards the event-page stop retry added for #615: one
 * terminateBackground() call left the state "running" on Firefox ESR,
 * because Firefox skips the stop while a background listener call is in
 * flight.
 *
 * And guards the probe-tab setup changed for #703: launchFirefox waits for
 * the settings page the extension opens on install and probes in that tab,
 * instead of navigating blank tabs that page can go into while it starts.
 */

import {
  anchorHandleFor,
  asArray,
  buildFirefoxOptions,
  CONTEXT_UNLOADED_MESSAGES,
  DOWNLOAD_ATTEMPTS,
  downloadRetryDelayMs,
  downloadWithRetry,
  formatScriptError,
  geckodriverDownloadVersion,
  geckodriverStartParams,
  INSTALL_OPTIONS_TAB_TIMEOUT_MS,
  isInstallReloadLeftover,
  OptionsTabSteps,
  PINNED_GECKODRIVER_VERSION,
  privateAddonInstallBody,
  SCRIPT_ERROR_STACK_FRAMES,
  StopBackgroundSteps,
  stopBackgroundWith,
  waitForInstallOptionsTab,
} from "../../e2e/helpers/firefox_driver";

/**
 * The moz:firefoxOptions capability blob selenium would send at session
 * creation — exactly what geckodriver 0.37.1 validates.
 */
const mozFirefoxOptions = (
  options: ReturnType<typeof buildFirefoxOptions>
): { args?: string[]; prefs?: Record<string, unknown>; binary?: string } =>
  options.get("moz:firefoxOptions") as {
    args?: string[];
    prefs?: Record<string, unknown>;
    binary?: string;
  };

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("geckodriverStartParams", () => {
  it("grants system access at the driver process, not via capabilities", () => {
    expect(geckodriverStartParams().allowSystemAccess).toBe(true);
  });

  it("keeps geckoDriverVersion off the start params", () => {
    // start() would forward it as an unknown --gecko-driver-version CLI
    // flag, which the geckodriver binary rejects at startup.
    expect(geckodriverStartParams()).not.toHaveProperty("geckoDriverVersion");
  });
});

describe("geckodriverDownloadVersion", () => {
  it("pins the driver download instead of floating on latest", () => {
    vi.stubEnv("GECKODRIVER_VERSION", "");
    expect(PINNED_GECKODRIVER_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
    expect(geckodriverDownloadVersion()).toBe(PINNED_GECKODRIVER_VERSION);
  });

  it("lets GECKODRIVER_VERSION override the pin", () => {
    vi.stubEnv("GECKODRIVER_VERSION", "0.99.0");
    expect(geckodriverDownloadVersion()).toBe("0.99.0");
  });
});

describe("buildFirefoxOptions", () => {
  it("never passes a *-remote-allow-system-access argument via capabilities", () => {
    vi.stubEnv("E2E_HEADED", "1");
    const headed = mozFirefoxOptions(buildFirefoxOptions()).args ?? [];
    vi.stubEnv("E2E_HEADED", "");
    const headless = mozFirefoxOptions(buildFirefoxOptions()).args ?? [];
    for (const arg of [...headed, ...headless]) {
      expect(arg).not.toMatch(/remote-allow-system-access/);
    }
  });

  it("runs headless unless E2E_HEADED=1", () => {
    vi.stubEnv("E2E_HEADED", "");
    expect(mozFirefoxOptions(buildFirefoxOptions()).args).toContain(
      "-headless"
    );
    vi.stubEnv("E2E_HEADED", "1");
    expect(mozFirefoxOptions(buildFirefoxOptions()).args ?? []).not.toContain(
      "-headless"
    );
  });

  it("honors FIREFOX_BIN", () => {
    vi.stubEnv("FIREFOX_BIN", "/opt/firefox-esr/firefox");
    expect(mozFirefoxOptions(buildFirefoxOptions()).binary).toBe(
      "/opt/firefox-esr/firefox"
    );
  });

  it("applies the noise-reduction prefs plus caller prefs", () => {
    const prefs = mozFirefoxOptions(
      buildFirefoxOptions({ "privacy.firstparty.isolate": true })
    ).prefs;
    expect(prefs).toMatchObject({
      "network.captive-portal-service.enabled": false,
      "browser.shell.checkDefaultBrowser": false,
      "privacy.firstparty.isolate": true,
    });
  });
});

describe("downloadWithRetry", () => {
  /** Records the backoff it is asked for and returns at once. */
  const recordingSleep = (delays: number[]) => async (ms: number) => {
    delays.push(ms);
  };

  it("downloads once when the download succeeds", async () => {
    const delays: number[] = [];
    const download = jest.fn().mockResolvedValue("/tmp/geckodriver");

    await expect(
      downloadWithRetry(download, "0.37.1", recordingSleep(delays))
    ).resolves.toBe("/tmp/geckodriver");

    expect(download).toHaveBeenCalledTimes(1);
    expect(download).toHaveBeenCalledWith("0.37.1");
    expect(delays).toEqual([]);
  });

  it("retries a transient failure and returns the binary", async () => {
    const delays: number[] = [];
    const download = jest
      .fn()
      .mockRejectedValueOnce(
        new Error(
          "Failed to download binary (statusCode 504): Gateway Time-out"
        )
      )
      .mockRejectedValueOnce(
        new Error("Failed to download binary (statusCode 502)")
      )
      .mockResolvedValue("/tmp/geckodriver");

    await expect(
      downloadWithRetry(download, "0.37.1", recordingSleep(delays))
    ).resolves.toBe("/tmp/geckodriver");

    expect(download).toHaveBeenCalledTimes(DOWNLOAD_ATTEMPTS);
    expect(delays).toEqual([downloadRetryDelayMs(1), downloadRetryDelayMs(2)]);
  });

  it("gives up with the last error once the attempts run out", async () => {
    const delays: number[] = [];
    const download = jest
      .fn()
      .mockRejectedValueOnce(new Error("first"))
      .mockRejectedValueOnce(new Error("second"))
      .mockRejectedValue(new Error("last"));

    await expect(
      downloadWithRetry(download, "0.37.1", recordingSleep(delays))
    ).rejects.toThrow("last");

    expect(download).toHaveBeenCalledTimes(DOWNLOAD_ATTEMPTS);
    expect(delays).toHaveLength(DOWNLOAD_ATTEMPTS - 1);
  });

  it("backs off longer after each failure", () => {
    expect(
      DOWNLOAD_ATTEMPTS,
      "one attempt is no retry at all"
    ).toBeGreaterThanOrEqual(2);
    const delays = Array.from({ length: DOWNLOAD_ATTEMPTS - 1 }, (_, i) =>
      downloadRetryDelayMs(i + 1)
    );
    expect(delays.every((ms) => ms > 0)).toBe(true);
    expect([...delays].sort((a, b) => a - b)).toEqual(delays);
  });
});

describe("privateAddonInstallBody", () => {
  // Matrix row 11 installs the add-on with private-window access through
  // geckodriver's Addon:Install endpoint, which Selenium's installAddon()
  // cannot reach: the body must stay a temporary install of the given zip.
  it("asks for a temporary install with private-window access", () => {
    expect(privateAddonInstallBody("/abs/builds/x_Firefox.zip")).toEqual({
      path: "/abs/builds/x_Firefox.zip",
      temporary: true,
      allowPrivateBrowsing: true,
    });
  });
});

describe("formatScriptError", () => {
  // A one-off "Promise rejected after context unloaded" on 2026-10-07
  // named only background.js. The report must carry where, when and how
  // the extension got there, so a repeat can be traced.
  const base = {
    sourceName: "moz-extension://uuid/bundles/background.js",
    lineNumber: 120,
    columnNumber: 7,
    errorMessage:
      "Promise rejected after context unloaded: An unexpected error occurred\n",
    timeStamp: Date.UTC(2026, 9, 7, 0, 53, 40, 123),
    stack: "",
  };

  it("names the line, column and time, and trims the message", () => {
    expect(formatScriptError(base)).toBe(
      "moz-extension://uuid/bundles/background.js:120:7: Promise rejected after context unloaded: An unexpected error occurred [2026-10-07T00:53:40.123Z]"
    );
  });

  it("leaves the position out when Firefox reports none", () => {
    expect(
      formatScriptError({ ...base, lineNumber: 0, columnNumber: 0 })
    ).toMatch(
      /^moz-extension:\/\/uuid\/bundles\/background\.js: Promise rejected/
    );
  });

  it("appends the first stack frames, one per indented line", () => {
    const frames = Array.from(
      { length: SCRIPT_ERROR_STACK_FRAMES + 2 },
      (_, i) => `fn${i}@moz-extension://uuid/bundles/background.js:${i + 1}:1`
    );
    const out = formatScriptError({ ...base, stack: frames.join("\n") + "\n" });
    const lines = out.split("\n");
    expect(lines).toHaveLength(1 + SCRIPT_ERROR_STACK_FRAMES);
    expect(lines[1]).toBe(
      "    at fn0@moz-extension://uuid/bundles/background.js:1:1"
    );
    expect(out).not.toContain(`fn${SCRIPT_ERROR_STACK_FRAMES}@`);
  });
});

describe("isInstallReloadLeftover", () => {
  // An install with private access reloads the add-on, which can unload
  // the first background page in the middle of init() (row 11, 2026-10-07
  // and 2026-10-19). Only that leftover may be dropped.
  const tappedAt = Date.UTC(2026, 9, 19, 20, 37, 40);
  const reloaded = { reloadedOnInstall: true, tappedAt };
  const leftover = {
    errorMessage: `${CONTEXT_UNLOADED_MESSAGES[0]}: An unexpected error occurred\n`,
    timeStamp: tappedAt - 15000,
  };

  it("drops a context-unloaded error from before the tap after a reloading install", () => {
    expect(isInstallReloadLeftover(leftover, reloaded)).toBe(true);
  });

  // With selenium-webdriver 4.54.0 the same reload leaves the resolved
  // variant, with no detail after it (row 11, 2026-12-05).
  it("drops the resolved-promise variant of the same leftover", () => {
    expect(
      isInstallReloadLeftover(
        { ...leftover, errorMessage: CONTEXT_UNLOADED_MESSAGES[1] },
        reloaded
      )
    ).toBe(true);
  });

  it("keeps the resolved-promise variant from the tap on", () => {
    expect(
      isInstallReloadLeftover(
        { errorMessage: CONTEXT_UNLOADED_MESSAGES[1], timeStamp: tappedAt },
        reloaded
      )
    ).toBe(false);
  });

  it("keeps it when the install did not reload the add-on", () => {
    expect(
      isInstallReloadLeftover(leftover, {
        ...reloaded,
        reloadedOnInstall: false,
      })
    ).toBe(false);
  });

  it("keeps it before the console tap is in", () => {
    expect(isInstallReloadLeftover(leftover, { reloadedOnInstall: true })).toBe(
      false
    );
  });

  it("keeps it from the tap on", () => {
    for (const timeStamp of [tappedAt, tappedAt + 1]) {
      expect(
        isInstallReloadLeftover({ ...leftover, timeStamp }, reloaded)
      ).toBe(false);
    }
  });

  it("keeps every other error", () => {
    expect(
      isInstallReloadLeftover(
        { ...leftover, errorMessage: "TypeError: x is undefined" },
        reloaded
      )
    ).toBe(false);
  });
});

describe("stopBackgroundWith", () => {
  /**
   * Fake steps: terminate() and readState() return the next scripted
   * state, and sleep() advances a fake clock.
   */
  const scripted = (
    terminates: string[],
    reads: string[] = []
  ): StopBackgroundSteps & { calls: string[]; clock: { t: number } } => {
    const calls: string[] = [];
    const clock = { t: 0 };
    return {
      calls,
      clock,
      terminate: async () => {
        calls.push("terminate");
        return terminates.shift() ?? "running";
      },
      readState: async () => {
        calls.push("read");
        return reads.shift() ?? "running";
      },
      sleep: async (ms) => {
        clock.t += ms;
      },
      now: () => clock.t,
    };
  };

  it("asks once when the first stop takes", async () => {
    const steps = scripted(["stopped"]);
    expect(await stopBackgroundWith(steps)).toEqual({
      state: "stopped",
      attempts: 1,
    });
    expect(steps.calls).toEqual(["terminate"]);
  });

  it("asks again when the stop was skipped and the state still reads running", async () => {
    const steps = scripted(["running", "stopped"], ["running"]);
    expect(await stopBackgroundWith(steps)).toEqual({
      state: "stopped",
      attempts: 2,
    });
    expect(steps.calls).toEqual(["terminate", "read", "terminate"]);
  });

  it("waits out a suspending background without asking again", async () => {
    const steps = scripted(["suspending"], ["suspending", "stopped"]);
    expect(await stopBackgroundWith(steps)).toEqual({
      state: "stopped",
      attempts: 1,
    });
    expect(steps.calls).toEqual(["terminate", "read", "read"]);
  });

  it("asks again once a starting background is running", async () => {
    const steps = scripted(["starting", "stopped"], ["starting", "running"]);
    expect(await stopBackgroundWith(steps)).toEqual({
      state: "stopped",
      attempts: 2,
    });
    expect(steps.calls).toEqual(["terminate", "read", "read", "terminate"]);
  });

  it("gives up with the last state once the timeout elapses", async () => {
    const steps = scripted([]);
    const result = await stopBackgroundWith(steps, 2000, 500);
    expect(result.state).toBe("running");
    // One ask at t=0, then one per 500 ms poll until past 2000 ms.
    expect(result.attempts).toBe(6);
    expect(steps.clock.t).toBe(2500);
  });
});

describe("asArray", () => {
  // #675: executeScript answered null while the settings page was still
  // loading, and .some on it threw out of a waitUntil retry loop.
  it("returns an array result unchanged", () => {
    const options = [["a", "A"]];
    expect(asArray(options)).toBe(options);
  });

  it.each([null, undefined, "text", 3, { length: 1 }])(
    "returns [] for the non-array result %j",
    (result) => {
      expect(asArray(result)).toEqual([]);
    }
  );

  it("lets .some keep polling on a null result", () => {
    expect(asArray<[string, string]>(null).some(([v]) => v === "x")).toBe(
      false
    );
  });
});

describe("waitForInstallOptionsTab", () => {
  const OPTIONS_URL = "moz-extension://uuid/settings/settings.html";

  /**
   * Fake steps over a scripted series of polls: each poll shows the tabs
   * listed for it, as [handle, url, loaded], and the last poll repeats.
   * sleep() advances a fake clock and moves on to the next poll.
   */
  const polls = (
    script: [string, string, boolean][][]
  ): OptionsTabSteps & { clock: { t: number }; sleeps: number[] } => {
    const clock = { t: 0 };
    const sleeps: number[] = [];
    let poll = 0;
    const tabs = () => script[Math.min(poll, script.length - 1)];
    const tab = (handle: string) => tabs().find(([h]) => h === handle);
    return {
      clock,
      sleeps,
      handles: async () => tabs().map(([handle]) => handle),
      urlOf: async (handle) => tab(handle)?.[1] ?? "",
      loaded: async (handle) => tab(handle)?.[2] ?? false,
      sleep: async (ms) => {
        sleeps.push(ms);
        clock.t += ms;
        poll += 1;
      },
      now: () => clock.t,
    };
  };

  it("takes the first tab once the page has gone into it and loaded", async () => {
    const steps = polls([
      [["first", "about:blank", true]],
      [["first", OPTIONS_URL, false]],
      [["first", OPTIONS_URL, true]],
    ]);
    expect(await waitForInstallOptionsTab(steps, OPTIONS_URL)).toBe("first");
    expect(steps.sleeps).toEqual([100, 100]);
  });

  it("finds the page in a tab of its own", async () => {
    const steps = polls([
      [["first", "about:blank", true]],
      [
        ["first", "about:blank", true],
        ["options", OPTIONS_URL, true],
      ],
    ]);
    expect(await waitForInstallOptionsTab(steps, OPTIONS_URL)).toBe("options");
  });

  it("does not take a tab that has the URL but is still loading", async () => {
    const steps = polls([[["first", OPTIONS_URL, false]]]);
    await expect(
      waitForInstallOptionsTab(steps, OPTIONS_URL, 1000, 250)
    ).rejects.toThrow(/did not open/);
  });

  it("ignores the extension's other pages and a URL it cannot read", async () => {
    const steps = polls([
      [
        ["first", "", true],
        ["popup", "moz-extension://uuid/popup/popup.html", true],
      ],
      [
        ["first", "", true],
        ["popup", "moz-extension://uuid/popup/popup.html", true],
        ["options", OPTIONS_URL, true],
      ],
    ]);
    expect(await waitForInstallOptionsTab(steps, OPTIONS_URL)).toBe("options");
  });

  it("gives up once the timeout elapses, naming the page and the install handler", async () => {
    const steps = polls([[["first", "about:blank", true]]]);
    await expect(
      waitForInstallOptionsTab(steps, OPTIONS_URL, 2000, 500)
    ).rejects.toThrow(
      `the extension did not open ${OPTIONS_URL} within 2000 ms of the install`
    );
    // Polls at 0, 500, 1000, 1500, 2000 and 2500 ms, the last past the deadline.
    expect(steps.clock.t).toBe(2500);
    await expect(
      waitForInstallOptionsTab(
        polls([[["first", "about:blank", true]]]),
        OPTIONS_URL,
        0
      )
    ).rejects.toThrow(/runtime\.onInstalled/);
  });

  it("waits up to 30 seconds by default", () => {
    expect(INSTALL_OPTIONS_TAB_TIMEOUT_MS).toBe(30000);
  });
});

describe("anchorHandleFor", () => {
  it("keeps another tab as the anchor", () => {
    expect(anchorHandleFor(["first", "probe"], "probe")).toBe("first");
    expect(anchorHandleFor(["probe", "second"], "probe")).toBe("second");
  });

  it("finds none when the probe tab is the only one", () => {
    expect(anchorHandleFor(["probe"], "probe")).toBeUndefined();
  });
});
