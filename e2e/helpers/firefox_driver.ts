/**
 * Part of Auto-Delete Cookies for Privacy, a fork of Cookie AutoDelete.
 * Copyright (c) 2026 j127. Licensed under MIT (see LICENSE).
 */

/**
 * Real-Firefox driver for the E2E suite: starts geckodriver, launches a
 * fresh headless profile with caller-supplied prefs, temporarily installs
 * the packaged Firefox artifact, and exposes a privileged "probe" that
 * runs code inside the extension's own settings page — the only place
 * with full browser.cookies visibility (partitioned, container, and FPI
 * cookies included). Nothing test-related ships in the artifact; the
 * probe rides entirely on the real settings page.
 */

import { readdirSync, statSync } from "fs";
import { join, resolve } from "path";
import {
  download as downloadGeckodriver,
  start as startGeckodriver,
} from "geckodriver";
import { Builder, WebDriver } from "selenium-webdriver";
import firefox from "selenium-webdriver/firefox";
import { FIREFOX_ADDON_ID } from "../../scripts/firefox_manifest";

const GECKODRIVER_PORT = 4447;

/**
 * node-geckodriver downloads the driver binary at run time and, left
 * unpinned, resolves "latest" — which broke CI on 2026-07-21 when
 * geckodriver 0.37.1 shipped. Pin the binary so the suite tests one
 * known browser/driver pair (bump together with `firefox-version` in
 * ci.yml, which since #427 takes one pinned Firefox per channel from the
 * e2e-firefox job's matrix). GECKODRIVER_VERSION overrides the pin (node-geckodriver's own
 * env knob, honored here too). Since node-geckodriver 6.1.1 the download
 * cache names each binary by version (geckodriver-<version> under
 * GECKODRIVER_CACHE_DIR, default OS temp dir), so a pin change fetches a
 * fresh binary locally too; before that the path was versionless and a
 * stale binary could shadow a new pin. CI points that variable at a
 * directory it caches between runs and keys on this constant, so the
 * cache holds just the pinned binary (.github/workflows/ci.yml).
 */
export const PINNED_GECKODRIVER_VERSION = "0.37.1";

/**
 * The driver version to download. || not ??: an empty
 * GECKODRIVER_VERSION must fall back to the pin, not reach
 * node-geckodriver as "" (which it treats as "fetch latest").
 */
export const geckodriverDownloadVersion = (): string =>
  process.env.GECKODRIVER_VERSION || PINNED_GECKODRIVER_VERSION;

/**
 * node-geckodriver forwards arbitrary camelCase params as --kebab-case
 * CLI flags, but 8.0.0's GeckodriverParameters type doesn't declare
 * allowSystemAccess yet; widen the type instead of casting the call.
 */
type GeckodriverStartParams = Parameters<typeof startGeckodriver>[0] & {
  allowSystemAccess?: boolean;
};

/**
 * Exported for the unit spec, which guards two contracts:
 *
 * - The chrome-context script (the UUID pref read) needs system access,
 *   which recent Firefox gates behind a startup flag — and as of
 *   geckodriver 0.37.1 that flag may no longer be set via capabilities
 *   ("Argument --remote-allow-system-access can't be set via
 *   capabilities"). It must be granted at the driver process with
 *   --allow-system-access, which geckodriver passes down to Firefox.
 *
 * - geckoDriverVersion must NOT appear here: start() forwards every
 *   param except cacheDir/customGeckoDriverPath/spawnOpts onto the
 *   geckodriver command line, and the binary exits on the unknown
 *   --gecko-driver-version flag (readiness poll then times out). The
 *   pin is applied by downloading first and starting the downloaded
 *   binary via customGeckoDriverPath (see ensureGeckodriver).
 */
export const geckodriverStartParams = (): GeckodriverStartParams => ({
  port: GECKODRIVER_PORT,
  allowSystemAccess: true,
});

export interface FirefoxSession {
  driver: WebDriver;
  /** moz-extension://<uuid> origin of the installed extension. */
  extensionOrigin: string;
  /** Window handle of the kept-open probe (settings) tab. */
  probeHandle: string;
  /**
   * Whether the install reloaded the add-on: an install with private
   * access does (installWithPrivateBrowsing), so the background page that
   * first started was unloaded, maybe in the middle of its init().
   */
  reloadedOnInstall: boolean;
  /**
   * When tapBackgroundConsoleErrors() first ran, in milliseconds since the
   * epoch, or undefined before that.
   */
  tappedAt?: number;
  quit: () => Promise<void>;
}

/**
 * The packaged artifact to install. package_zip_firefox names zips by git
 * describe, so pick the newest matching zip rather than hardcoding one.
 */
const newestFirefoxZip = (): string => {
  // vitest runs the suite from the repo root; resolve from cwd rather
  // than module URL games (ESM has no __dirname).
  const dir = resolve("builds");
  let newest: { path: string; mtimeMs: number } | undefined;
  let entries: string[] = [];
  try {
    entries = readdirSync(dir);
  } catch {
    // fall through to the error below
  }
  for (const entry of entries) {
    if (!entry.endsWith("_Firefox.zip")) continue;
    const path = join(dir, entry);
    const { mtimeMs } = statSync(path);
    if (!newest || mtimeMs > newest.mtimeMs) newest = { path, mtimeMs };
  }
  if (!newest) {
    throw new Error(
      "no packaged Firefox zip found; run `just package_zip_firefox` first (the e2e_firefox recipe does)"
    );
  }
  return newest.path;
};

/**
 * Attempts for the driver download. GitHub's release download answers
 * with a transient 5xx now and then — a 504 failed the e2e-firefox job on
 * 2026-09-21 (#398) — and the binary is fetched once per run, before the
 * first spec file, so one bad response used to fail the whole suite.
 */
export const DOWNLOAD_ATTEMPTS = 3;

/** Backoff before retrying: 500ms after the first failure, 1s after the second. */
export const downloadRetryDelayMs = (attempt: number): number => attempt * 500;

/** The part of node-geckodriver's download() that downloadWithRetry needs. */
type DownloadGeckodriver = (version: string) => Promise<string>;

const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Download the pinned driver, retrying a transient failure. Its
 * collaborators are injected so the unit spec can drive the retry path
 * without touching the network; ensureGeckodriver passes the real ones.
 * The last error surfaces unchanged once the attempts run out.
 */
export const downloadWithRetry = async (
  download: DownloadGeckodriver,
  version: string,
  sleep: (ms: number) => Promise<void> = wait
): Promise<string> => {
  for (let attempt = 1; ; attempt++) {
    try {
      return await download(version);
    } catch (error) {
      if (attempt >= DOWNLOAD_ATTEMPTS) throw error;
      await sleep(downloadRetryDelayMs(attempt));
    }
  }
};

let geckodriverProcess: { kill: () => void } | undefined;

const ensureGeckodriver = async (): Promise<string> => {
  if (!geckodriverProcess) {
    // Download the pinned driver up front and start that exact binary;
    // passing geckoDriverVersion to start() instead would leak it onto
    // the binary's own command line (see geckodriverStartParams).
    const binaryPath = await downloadWithRetry(
      downloadGeckodriver,
      geckodriverDownloadVersion()
    );
    geckodriverProcess = (await startGeckodriver({
      ...geckodriverStartParams(),
      customGeckoDriverPath: binaryPath,
    })) as unknown as { kill: () => void };
    // geckodriver has no readiness signal on stdout we can await through
    // this API; poll the status endpoint instead.
    const deadline = Date.now() + 15000;
    for (;;) {
      try {
        const res = await fetch(`http://127.0.0.1:${GECKODRIVER_PORT}/status`);
        if (res.ok) break;
      } catch {
        // not up yet
      }
      if (Date.now() > deadline) {
        throw new Error("geckodriver did not become ready within 15s");
      }
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  return `http://127.0.0.1:${GECKODRIVER_PORT}`;
};

export const stopGeckodriver = (): void => {
  geckodriverProcess?.kill();
  geckodriverProcess = undefined;
};

/**
 * Builds the Firefox launch options. Exported for the unit spec, which
 * guards the geckodriver ≥0.37.1 contract: system access is granted via
 * the driver's --allow-system-access flag (see geckodriverStartParams),
 * so no *-remote-allow-system-access argument may appear here — passing
 * it via capabilities fails session creation.
 */
export const buildFirefoxOptions = (
  prefs: Record<string, string | number | boolean> = {}
): firefox.Options => {
  const options = new firefox.Options();
  if (process.env.E2E_HEADED !== "1") options.addArguments("-headless");
  const binary = process.env.FIREFOX_BIN;
  if (binary) options.setBinary(binary);
  // The suite talks to localhost fixtures; disable the captive-portal and
  // similar background noise so logs stay readable.
  options.setPreference("network.captive-portal-service.enabled", false);
  options.setPreference("browser.shell.checkDefaultBrowser", false);
  for (const [name, value] of Object.entries(prefs)) {
    options.setPreference(name, value);
  }
  return options;
};

export interface LaunchOptions {
  /**
   * Install the add-on with private-window access, as when a person ticks
   * "Allow this extension to run in private windows" at the install
   * prompt. Off by default, like a fresh install.
   */
  allowPrivateBrowsing?: boolean;
}

/**
 * The body of geckodriver's Addon:Install command for a temporary install
 * with private-window access. Exported for the unit spec.
 */
export const privateAddonInstallBody = (
  zipPath: string
): { path: string; temporary: true; allowPrivateBrowsing: true } => ({
  path: zipPath,
  temporary: true,
  allowPrivateBrowsing: true,
});

/**
 * Installs the packaged artifact as a temporary add-on with private-window
 * access. Selenium's installAddon() sends only the path and the temporary
 * flag, so this goes to geckodriver's Addon:Install endpoint directly,
 * which takes allowPrivateBrowsing too. Marionette grants that access
 * after the install and then calls addon.reload() (remote/shared/
 * Addon.sys.mjs), so the background page that started first is unloaded
 * again at once; see isInstallReloadLeftover().
 */
const installWithPrivateBrowsing = async (
  driver: WebDriver,
  serverUrl: string,
  zipPath: string
): Promise<void> => {
  const sessionId = (await driver.getSession()).getId();
  const res = await fetch(
    `${serverUrl}/session/${sessionId}/moz/addon/install`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(privateAddonInstallBody(zipPath)),
    }
  );
  if (!res.ok) {
    throw new Error(
      `add-on install with private access failed: ${res.status} ${await res.text()}`
    );
  }
};

/**
 * How long launchFirefox waits for the settings page the extension opens
 * on install (runtime.onInstalled in src/background.ts). It usually shows
 * within a second or two of the install.
 */
export const INSTALL_OPTIONS_TAB_TIMEOUT_MS = 30000;

/** What waitForInstallOptionsTab drives; injected so the loop is testable. */
export interface OptionsTabSteps {
  /** The window handle of every open tab. */
  handles: () => Promise<string[]>;
  /** The URL the tab shows, or "" while it cannot be read. */
  urlOf: (handle: string) => Promise<string>;
  /**
   * Whether the tab's document has finished loading, as driver.get()
   * waits for; false while that cannot be read.
   */
  loaded: (handle: string) => Promise<boolean>;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
}

/**
 * Waits for a tab showing optionsUrl whose document has finished loading,
 * and returns its handle; throws once timeoutMs elapses without one.
 *
 * On install the extension opens its settings page with
 * runtime.openOptionsPage(). Firefox puts it into the selected tab when
 * that tab is blank, into a tab already showing the page, or else into a
 * new tab, and when that happens depends on how long the background's
 * startup takes. launchFirefox used to set up its own tabs without waiting
 * for it: it parked the first tab on about:blank and opened the probe tab
 * from a new blank tab. When the extension's page had just gone into one
 * of those blank tabs, the harness's next navigation of that tab unloaded
 * the page while it was still starting, and Firefox logged "Promise
 * resolved after context unloaded" (initTheme) and "Promise rejected
 * after context unloaded: Actor 'Conduits' destroyed before query
 * 'RuntimeMessage' was resolved" (createUIStore) for it, which failed
 * row 12's extensionScriptErrors check once on CI (#703). Taking the
 * extension's own tab as the probe tab means no extension page is ever
 * unloaded at launch.
 */
export const waitForInstallOptionsTab = async (
  steps: OptionsTabSteps,
  optionsUrl: string,
  timeoutMs = INSTALL_OPTIONS_TAB_TIMEOUT_MS,
  intervalMs = 100
): Promise<string> => {
  const deadline = steps.now() + timeoutMs;
  for (;;) {
    for (const handle of await steps.handles()) {
      if (
        (await steps.urlOf(handle)) === optionsUrl &&
        (await steps.loaded(handle))
      ) {
        return handle;
      }
    }
    if (steps.now() > deadline) {
      throw new Error(
        `the extension did not open ${optionsUrl} within ${timeoutMs} ms of the install; launchFirefox takes the tab that runtime.onInstalled opens (src/background.ts) as the probe tab (#703)`
      );
    }
    await steps.sleep(intervalMs);
  }
};

/**
 * A tab other than the probe tab, to keep as the anchor (see
 * openProbeTab), or undefined when the probe tab is the only one.
 */
export const anchorHandleFor = (
  handles: string[],
  probeHandle: string
): string | undefined => handles.find((handle) => handle !== probeHandle);

/**
 * The probe tab after an install with private access, which opened no
 * settings page in any of the six probe runs for #703: Marionette's
 * addon.reload() unloads the first background page before its
 * runtime.onInstalled handler gets that far, and the reloaded one starts
 * with reason "update", which opens nothing on the same version. The
 * add-on is reloaded before the install command returns, so no
 * openOptionsPage() call can still be on its way when this runs. Should
 * the first background page ever open the page before the reload, what
 * unloading it leaves comes before the console tap, which
 * isInstallReloadLeftover() already drops for these sessions.
 */
const openProbeTab = async (
  driver: WebDriver,
  settingsUrl: string
): Promise<string> => {
  // The initial window stays parked on about:blank as an anchor so the
  // probe tab is never the session's last window (a session whose last
  // window closed cannot open a new one).
  await driver.get("about:blank");
  await driver.switchTo().newWindow("tab");
  await driver.get(settingsUrl);
  return driver.getWindowHandle();
};

/**
 * The probe tab after an ordinary install: the settings page the extension
 * opens on install, taken over once it has loaded (see
 * waitForInstallOptionsTab), with a blank tab beside it as the anchor.
 * Until the page opens, the first tab is the only one, so switching to it
 * to read its URL changes nothing that openOptionsPage() looks at.
 */
const takeInstallOptionsTab = async (
  driver: WebDriver,
  settingsUrl: string
): Promise<string> => {
  const probeHandle = await waitForInstallOptionsTab(
    {
      handles: () => driver.getAllWindowHandles(),
      urlOf: async (handle) => {
        try {
          await driver.switchTo().window(handle);
          return await driver.getCurrentUrl();
        } catch {
          return "";
        }
      },
      loaded: async (handle) => {
        try {
          await driver.switchTo().window(handle);
          return (
            (await driver.executeScript("return document.readyState;")) ===
            "complete"
          );
        } catch {
          return false;
        }
      },
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      now: () => Date.now(),
    },
    settingsUrl
  );
  if (
    anchorHandleFor(await driver.getAllWindowHandles(), probeHandle) ===
    undefined
  ) {
    // The page went into the first tab, as it does when that tab is still
    // blank. A new tab opens on about:blank.
    await driver.switchTo().newWindow("tab");
  }
  await driver.switchTo().window(probeHandle);
  return probeHandle;
};

/**
 * Launches Firefox with the extension installed and the probe tab open.
 * FIREFOX_BIN overrides the binary (e.g. Firefox ESR for the ESR column).
 */
export const launchFirefox = async (
  prefs: Record<string, string | number | boolean> = {},
  launchOptions: LaunchOptions = {}
): Promise<FirefoxSession> => {
  const serverUrl = await ensureGeckodriver();
  const options = buildFirefoxOptions(prefs);

  const driver = (await new Builder()
    .forBrowser("firefox")
    .setFirefoxOptions(options)
    .usingServer(serverUrl)
    .build()) as firefox.Driver;

  const zipPath = newestFirefoxZip();
  if (launchOptions.allowPrivateBrowsing) {
    await installWithPrivateBrowsing(driver, serverUrl, zipPath);
  } else {
    await driver.installAddon(zipPath, true);
  }

  // The internal UUID is minted per profile; it lives in a pref only
  // chrome-context script can read.
  await driver.setContext(firefox.Context.CHROME);
  const uuidJson = (await driver.executeScript(
    'return Services.prefs.getStringPref("extensions.webextensions.uuids");'
  )) as string;
  await driver.setContext(firefox.Context.CONTENT);
  const uuid = (JSON.parse(uuidJson) as Record<string, string>)[
    FIREFOX_ADDON_ID
  ];
  if (!uuid) {
    throw new Error(
      `extension uuid not found for ${FIREFOX_ADDON_ID} in ${uuidJson}`
    );
  }
  const extensionOrigin = `moz-extension://${uuid}`;
  const settingsUrl = `${extensionOrigin}/settings/settings.html`;

  const probeHandle = launchOptions.allowPrivateBrowsing
    ? await openProbeTab(driver, settingsUrl)
    : await takeInstallOptionsTab(driver, settingsUrl);

  return {
    driver,
    extensionOrigin,
    probeHandle,
    reloadedOnInstall: launchOptions.allowPrivateBrowsing === true,
    quit: async () => {
      await driver.quit();
    },
  };
};

/**
 * Runs a privileged command in the settings-page context. The page's CSP
 * does not apply to webdriver-injected script, and the script runs with
 * the extension principal, so browser.* is fully available.
 */
export const probe = async (
  session: FirefoxSession,
  op:
    | { kind: "getAllCookies"; details: Record<string, unknown> }
    | { kind: "getState" }
    | { kind: "updateSettings"; settings: Record<string, unknown> }
    | { kind: "diagnostics" }
    | { kind: "getSessionStorage" }
    | {
        kind: "browsingDataRemove";
        options: Record<string, unknown>;
        dataTypes: Record<string, boolean>;
      }
    | { kind: "dispatch"; action: Record<string, unknown> }
    | { kind: "createContainer"; name: string }
    | { kind: "removeContainer"; cookieStoreId: string }
    | { kind: "queryContainers" }
    | { kind: "openContainerTab"; url: string; cookieStoreId: string }
    | { kind: "closeTabById"; tabId: number }
): Promise<unknown> => {
  const { driver, probeHandle } = session;
  await driver.switchTo().window(probeHandle);
  return driver.executeAsyncScript(
    `
    const [op, done] = [arguments[0], arguments[arguments.length - 1]];
    (async () => {
      if (op.kind === "getAllCookies") {
        return browser.cookies.getAll(op.details);
      }
      if (op.kind === "getState") {
        const stored = await browser.storage.local.get("state");
        return JSON.parse(stored.state ?? "{}");
      }
      if (op.kind === "diagnostics") {
        const stored = await browser.storage.local.get("state");
        const state = JSON.parse(stored.state ?? "{}");
        return {
          pendingCleanup: await browser.storage.session.get("pendingCleanup"),
          alarms: await browser.alarms.getAll(),
          activeMode: state.settings?.activeMode?.value,
          delay: state.settings?.delayBeforeClean?.value,
          activityLog: (state.activityLog ?? []).slice(0, 2),
        };
      }
      if (op.kind === "updateSettings") {
        // Dispatch through the real UI store bridge, exactly like the
        // settings page does: the background store updates live and
        // persists itself. No extension reload, so no window teardown,
        // and no race against the background's own persist debounce.
        for (const [name, value] of Object.entries(op.settings)) {
          await browser.runtime.sendMessage({
            type: "@@STORE_DISPATCH",
            action: { type: "UPDATE_SETTING", payload: { name, value } },
          });
        }
        // The background persists its store on a 1s debounce; poll the
        // persisted copy so callers get a confirmed read-back.
        const readBack = async () => {
          const stored = await browser.storage.local.get("state");
          const state = JSON.parse(stored.state ?? "{}");
          return Object.fromEntries(
            Object.keys(op.settings).map((name) => [
              name,
              state.settings?.[name]?.value,
            ])
          );
        };
        const deadline = Date.now() + 8000;
        for (;;) {
          const values = await readBack();
          const allApplied = Object.entries(op.settings).every(
            ([name, value]) => values[name] === value
          );
          if (allApplied || Date.now() > deadline) return values;
          await new Promise((r) => setTimeout(r, 300));
        }
      }
      if (op.kind === "getSessionStorage") {
        return browser.storage.session.get(null);
      }
      if (op.kind === "browsingDataRemove") {
        try {
          await browser.browsingData.remove(op.options, op.dataTypes);
          return { ok: true };
        } catch (e) {
          return { ok: false, error: String(e) };
        }
      }
      if (op.kind === "dispatch") {
        // One action through the UI store bridge, as the popup and the
        // settings page send it. Callers poll the persisted state for the
        // result (1s persist debounce, see updateSettings).
        await browser.runtime.sendMessage({
          type: "@@STORE_DISPATCH",
          action: op.action,
        });
        return { ok: true };
      }
      // Containers (contextualIdentities). Each op reports a rejection as
      // { error } instead of throwing, because a rejection is the expected
      // answer while privacy.userContext.enabled is off (matrix row 10).
      if (op.kind === "createContainer") {
        try {
          const identity = await browser.contextualIdentities.create({
            name: op.name,
            color: "blue",
            icon: "fingerprint",
          });
          return { cookieStoreId: identity.cookieStoreId };
        } catch (e) {
          return { error: String(e) };
        }
      }
      if (op.kind === "removeContainer") {
        try {
          await browser.contextualIdentities.remove(op.cookieStoreId);
          return { ok: true };
        } catch (e) {
          return { error: String(e) };
        }
      }
      if (op.kind === "queryContainers") {
        try {
          const identities = await browser.contextualIdentities.query({});
          return { cookieStoreIds: identities.map((i) => i.cookieStoreId) };
        } catch (e) {
          return { error: String(e) };
        }
      }
      if (op.kind === "openContainerTab") {
        // Opened in the background so the probe tab keeps the focus that
        // webdriver commands rely on; waits for the load to finish.
        const tab = await browser.tabs.create({
          active: false,
          cookieStoreId: op.cookieStoreId,
          url: op.url,
        });
        const deadline = Date.now() + 15000;
        for (;;) {
          const current = await browser.tabs.get(tab.id);
          if (current.status === "complete" && current.url === op.url) {
            return { tabId: tab.id };
          }
          if (Date.now() > deadline) {
            throw new Error("container tab did not load: " + op.url);
          }
          await new Promise((r) => setTimeout(r, 200));
        }
      }
      if (op.kind === "closeTabById") {
        await browser.tabs.remove(op.tabId);
        return { ok: true };
      }
      throw new Error("unknown probe op: " + op.kind);
    })().then(done, (e) => done({ probeError: String(e) }));
    `,
    op
  );
};

/**
 * Reads a boolean Firefox pref from chrome context (the same route as the
 * UUID read in launchFirefox), or null when the pref is unset. Leaves the
 * driver back in content context.
 */
export const readBoolPref = async (
  session: FirefoxSession,
  name: string
): Promise<boolean | null> => {
  const driver = session.driver as firefox.Driver;
  await driver.setContext(firefox.Context.CHROME);
  try {
    return (await driver.executeScript(
      `const name = arguments[0];
       return Services.prefs.getPrefType(name) === Services.prefs.PREF_BOOL
         ? Services.prefs.getBoolPref(name)
         : null;`,
      name
    )) as boolean | null;
  } finally {
    await driver.setContext(firefox.Context.CONTENT);
  }
};

/** Sets a boolean Firefox pref from chrome context; see readBoolPref. */
export const setBoolPref = async (
  session: FirefoxSession,
  name: string,
  value: boolean
): Promise<void> => {
  const driver = session.driver as firefox.Driver;
  await driver.setContext(firefox.Context.CHROME);
  try {
    await driver.executeScript(
      "Services.prefs.setBoolPref(arguments[0], arguments[1]);",
      name,
      value
    );
  } finally {
    await driver.setContext(firefox.Context.CONTENT);
  }
};

/**
 * Wraps an async function body for executeAsyncScript: the body sees its
 * arguments as `args` and may await; a rejection comes back as
 * { scriptError } so the caller can throw it with the message intact.
 */
const asyncScript = (body: string): string => `
  const done = arguments[arguments.length - 1];
  const args = Array.prototype.slice.call(arguments, 0, -1);
  (async () => { ${body} })().then(done, (e) => done({ scriptError: String(e) }));
`;

const unwrapScriptResult = (where: string, result: unknown): unknown => {
  if (
    result !== null &&
    typeof result === "object" &&
    "scriptError" in result
  ) {
    throw new Error(
      `${where} script failed: ${(result as { scriptError: string }).scriptError}`
    );
  }
  return result;
};

/**
 * Runs an async function body in chrome context, where Firefox's own
 * modules (Services, ChromeUtils, WebExtensionPolicy) are reachable. The
 * body reads its arguments from `args`. Leaves the driver back in content
 * context.
 */
export const inChrome = async (
  session: FirefoxSession,
  body: string,
  ...args: unknown[]
): Promise<unknown> => {
  const driver = session.driver as firefox.Driver;
  await driver.setContext(firefox.Context.CHROME);
  try {
    return unwrapScriptResult(
      "chrome-context",
      await driver.executeAsyncScript(asyncScript(body), ...args)
    );
  } finally {
    await driver.setContext(firefox.Context.CONTENT);
  }
};

/**
 * Runs an async function body in the probe (settings) tab, with the
 * extension's own browser.* APIs. For one-off calls the fixed probe() ops
 * don't cover; the body reads its arguments from `args`.
 */
export const inProbe = async (
  session: FirefoxSession,
  body: string,
  ...args: unknown[]
): Promise<unknown> => {
  const { driver, probeHandle } = session;
  await driver.switchTo().window(probeHandle);
  return unwrapScriptResult(
    "probe",
    await driver.executeAsyncScript(asyncScript(body), ...args)
  );
};

/** The fields of one nsIScriptError that extensionScriptErrors() reads. */
export interface RawScriptError {
  sourceName: string;
  lineNumber: number;
  columnNumber: number;
  errorMessage: string;
  /** Milliseconds since the epoch, as the console service stamps it. */
  timeStamp: number;
  /** The SavedFrame stack as text, or "" when the error carries none. */
  stack: string;
}

/** Stack frames kept per error: enough to reach the extension's own call. */
export const SCRIPT_ERROR_STACK_FRAMES = 5;

/**
 * "<source>:<line>:<col>: <message> [<ISO time>]", plus the first stack
 * frames on indented lines. A one-off "Promise rejected after context
 * unloaded" in row 11 on 2026-10-07 named only background.js, which left
 * no way to tell which call it was or whether it came from startup or from
 * the test itself; the line, time and stack answer both next time.
 */
export const formatScriptError = (raw: RawScriptError): string => {
  const where =
    raw.lineNumber > 0
      ? `${raw.sourceName}:${raw.lineNumber}:${raw.columnNumber}`
      : raw.sourceName;
  const when = Number.isFinite(raw.timeStamp)
    ? ` [${new Date(raw.timeStamp).toISOString()}]`
    : "";
  const frames = raw.stack
    .split("\n")
    .map((frame) => frame.trim())
    .filter((frame) => frame !== "")
    .slice(0, SCRIPT_ERROR_STACK_FRAMES)
    .map((frame) => `\n    at ${frame}`)
    .join("");
  return `${where}: ${raw.errorMessage.trim()}${when}${frames}`;
};

/**
 * Firefox's messages for a promise of a page that has since unloaded: one
 * for a promise that rejects, one for a promise that resolves. Which one
 * the install reload leaves depends on which of init()'s API calls is in
 * flight at the unload: up to selenium-webdriver 4.53 it was the rejected
 * one; from 4.54, which lets Firefox choose its own BiDi port
 * (SeleniumHQ/selenium#18351) and so shifts the launch timing, it is the
 * resolved one, at the same `init@background.js` frame.
 */
export const CONTEXT_UNLOADED_MESSAGES = [
  "Promise rejected after context unloaded",
  "Promise resolved after context unloaded",
] as const;

/**
 * Whether a script error was left by the reload an install with private
 * access does (installWithPrivateBrowsing). That reload can unload the
 * first background page while its init() still waits on an API call, and
 * Firefox then reports "Promise rejected after context unloaded" for it
 * (row 11: once on 2026-10-07, and on 2026-10-19 with the stack
 * `init@background.js`, two seconds after launch), or "Promise resolved
 * after context unloaded" (every row-11 run with selenium-webdriver 4.54.0
 * on Firefox 161.0.1, 2026-12-05, same frame). Only those messages,
 * only for such a session, and only before the console tap: once the tap
 * is in, a background page that unloads again makes
 * backgroundConsoleErrors() throw, and its errors count again here.
 */
export const isInstallReloadLeftover = (
  raw: Pick<RawScriptError, "errorMessage" | "timeStamp">,
  session: Pick<FirefoxSession, "reloadedOnInstall" | "tappedAt">
): boolean =>
  session.reloadedOnInstall &&
  session.tappedAt !== undefined &&
  raw.timeStamp < session.tappedAt &&
  CONTEXT_UNLOADED_MESSAGES.some((message) =>
    raw.errorMessage.trim().startsWith(message)
  );

/**
 * Uncaught exceptions and unhandled rejections that any of the extension's
 * pages (background, popup, settings) reported to Firefox's console
 * service since the browser started, formatted by formatScriptError().
 * Warnings are left out, and so is what isInstallReloadLeftover() matches.
 * console.error calls are not in this list: they stay in the extension
 * process.
 */
export const extensionScriptErrors = async (
  session: FirefoxSession
): Promise<string[]> =>
  (
    (await inChrome(
      session,
      `const origin = args[0];
       return Services.console
         .getMessageArray()
         .filter(
           (m) =>
             m instanceof Ci.nsIScriptError &&
             !(m.flags & Ci.nsIScriptError.warningFlag) &&
             !(m.flags & Ci.nsIScriptError.infoFlag) &&
             typeof m.sourceName === "string" &&
             m.sourceName.startsWith(origin + "/")
         )
         .map((m) => ({
           sourceName: m.sourceName,
           lineNumber: m.lineNumber,
           columnNumber: m.columnNumber,
           errorMessage: m.errorMessage,
           timeStamp: m.timeStamp,
           // Only read when an error exists, so CI rarely runs it: a
           // quirk here must never hide the error itself.
           stack: (() => {
             try {
               return m.stack ? String(m.stack) : "";
             } catch {
               return "";
             }
           })(),
         }));`,
      session.extensionOrigin
    )) as RawScriptError[]
  )
    .filter((raw) => !isInstallReloadLeftover(raw, session))
    .map(formatScriptError);

/**
 * Starts recording the background page's console.error calls, which is
 * where adcpLog(..., "error") lands (a caught cookies.getAll rejection, for
 * one). Firefox runs the event page in the extension process, so the probe
 * reaches it with runtime.getBackgroundPage(); the tap lives only as long
 * as that background document does, and backgroundConsoleErrors() fails
 * loudly if it has been replaced since. The first call also stamps
 * session.tappedAt, which isInstallReloadLeftover() reads.
 */
export const tapBackgroundConsoleErrors = async (
  session: FirefoxSession
): Promise<void> => {
  session.tappedAt ??= Date.now();
  await inProbe(
    session,
    `const bg = await browser.runtime.getBackgroundPage();
     if (bg.__e2eConsoleErrors) return;
     bg.__e2eConsoleErrors = [];
     const original = bg.console.error.bind(bg.console);
     bg.console.error = (...parts) => {
       bg.__e2eConsoleErrors.push(parts.map(String).join(" "));
       original(...parts);
     };`
  );
};

/** What the background logged through console.error since the tap. */
export const backgroundConsoleErrors = async (
  session: FirefoxSession
): Promise<string[]> => {
  const recorded = (await inProbe(
    session,
    `const bg = await browser.runtime.getBackgroundPage();
     return bg.__e2eConsoleErrors ?? null;`
  )) as string[] | null;
  if (recorded === null) {
    throw new Error(
      "the background page restarted since tapBackgroundConsoleErrors(); its errors were not recorded"
    );
  }
  return recorded;
};

/** Opens url in a new tab, waits for load, returns its handle. */
export const openTab = async (
  session: FirefoxSession,
  url: string
): Promise<string> => {
  const { driver } = session;
  await driver.switchTo().newWindow("tab");
  await driver.get(url);
  return driver.getWindowHandle();
};

/** Closes the given tab and returns focus to the probe tab. */
export const closeTab = async (
  session: FirefoxSession,
  handle: string
): Promise<void> => {
  const { driver, probeHandle } = session;
  await driver.switchTo().window(handle);
  await driver.close();
  await driver.switchTo().window(probeHandle);
};

/**
 * An executeScript result as an array, or [] when it is not one.
 * executeScript can answer null (or undefined) while a page is still
 * loading or re-rendering; code inside a waitUntil loop that calls
 * .some or .map on the raw result would throw a TypeError that escapes the
 * retry instead of counting as "not ready yet" (#675).
 */
export const asArray = <T>(result: unknown): T[] =>
  Array.isArray(result) ? (result as T[]) : [];

/** Polls fn until it returns true or the timeout elapses. */
export const waitUntil = async (
  fn: () => Promise<boolean>,
  timeoutMs = 30000,
  intervalMs = 500
): Promise<boolean> => {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await fn()) return true;
    if (Date.now() > deadline) return false;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
};

/** The steps stopBackgroundWith drives; injected so the loop is testable. */
export interface StopBackgroundSteps {
  /**
   * Asks Firefox to stop the background if it is running, and returns the
   * state right after.
   */
  terminate: () => Promise<string>;
  /** Reads the background state without waking the background. */
  readState: () => Promise<string>;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
}

export interface StopBackgroundResult {
  /** The last state read: "stopped" on success. */
  state: string;
  /** How many times the stop was asked for. */
  attempts: number;
}

/**
 * Asks for the stop until the background state reads "stopped", or the
 * timeout elapses. A single call is not enough (#615): Firefox's
 * extension.terminateBackground() returns without stopping, leaving the
 * state "running", when a background event listener call is still in
 * flight (it only resets the idle timer and forgets those calls), and an
 * event arriving while the background is "suspending" cancels the stop.
 * A cookie change or tab event from the previous step is enough. A
 * "suspending" or "starting" state is waited out, and a "running" one is
 * asked to stop again.
 */
export const stopBackgroundWith = async (
  steps: StopBackgroundSteps,
  timeoutMs = 15000,
  intervalMs = 500
): Promise<StopBackgroundResult> => {
  const deadline = steps.now() + timeoutMs;
  let attempts = 1;
  let state = await steps.terminate();
  for (;;) {
    if (state === "stopped" || steps.now() > deadline) {
      return { state, attempts };
    }
    await steps.sleep(intervalMs);
    state = await steps.readState();
    if (state === "running") {
      attempts += 1;
      state = await steps.terminate();
    }
  }
};

/**
 * Stops the extension's event page the way about:debugging's "Terminate
 * background script" does (Extension.terminateBackground in chrome
 * context), retrying until it is stopped; see stopBackgroundWith. Reading
 * the state from chrome context does not wake the background.
 */
export const stopBackground = (
  session: FirefoxSession,
  timeoutMs = 15000
): Promise<StopBackgroundResult> =>
  stopBackgroundWith(
    {
      terminate: async () =>
        (await inChrome(
          session,
          `const extension = WebExtensionPolicy.getByID(args[0]).extension;
           if (extension.backgroundState === "running") {
             await extension.terminateBackground();
           }
           return extension.backgroundState;`,
          FIREFOX_ADDON_ID
        )) as string,
      readState: async () =>
        (await inChrome(
          session,
          `return WebExtensionPolicy.getByID(args[0]).extension.backgroundState;`,
          FIREFOX_ADDON_ID
        )) as string,
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      now: () => Date.now(),
    },
    timeoutMs
  );
