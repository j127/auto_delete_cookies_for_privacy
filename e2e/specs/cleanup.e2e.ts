/**
 * Part of Auto-Delete Cookies for Privacy, a fork of Cookie AutoDelete.
 * Copyright (c) 2026 j127. Licensed under MIT (see LICENSE).
 */

/**
 * Matrix rows 2 (baseline cleanup), 3 (TCP partitioned tracker), and 13
 * (site-data cleanup) against a real headless Firefox. See
 * docs/testing-firefox.md; each test names its row.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  closeTab,
  FirefoxSession,
  launchFirefox,
  openTab,
  probe,
  stopGeckodriver,
  waitUntil,
} from "../helpers/firefox_driver";
import { FixtureServer, startFixtureServer } from "../helpers/fixture_server";

interface ProbeCookie {
  name: string;
  domain: string;
  partitionKey?: { topLevelSite?: string };
  firstPartyDomain?: string;
}

let session: FirefoxSession;
let fixture: FixtureServer;

const cookiesFor = async (
  details: Record<string, unknown>
): Promise<ProbeCookie[]> =>
  (await probe(session, {
    kind: "getAllCookies",
    details: { firstPartyDomain: null, partitionKey: {}, ...details },
  })) as ProbeCookie[];

/**
 * Opens url, runs the checks that need the tab open, and closes the tab
 * even when a check fails. Closing is the action under test in every row
 * here, and an open tab protects its site: a tab left behind by one failed
 * row kept the next row's localhost cookies from ever being cleaned, so a
 * single failure read as two (first seen on Firefox ESR 140, #427).
 */
const whileOpen = async (
  url: string,
  checks: () => Promise<void>
): Promise<void> => {
  const tab = await openTab(session, url);
  try {
    await checks();
  } finally {
    await closeTab(session, tab);
  }
};

beforeAll(async () => {
  fixture = await startFixtureServer();
  session = await launchFirefox();
  // Automatic cleaning on, shortest delay; site-data types stay at their
  // defaults (all on). The background re-reads state after the reload.
  const applied = await probe(session, {
    kind: "updateSettings",
    settings: { activeMode: true, delayBeforeClean: 1 },
  });
  if ((applied as { activeMode?: unknown }).activeMode !== true) {
    throw new Error(`settings not applied: ${JSON.stringify(applied)}`);
  }
}, 120000);

afterAll(async () => {
  await session?.quit();
  stopGeckodriver();
  await fixture?.stop();
});

describe("row 2: baseline cleanup under default TCP", () => {
  it("removes a site's cookies after its tab closes", async () => {
    await whileOpen(`${fixture.primary}/cookies`, async () => {
      const appeared = await waitUntil(async () => {
        const names = (await cookiesFor({ domain: "localhost" })).map(
          (c) => c.name
        );
        return names.includes("e2e_header") && names.includes("e2e_js");
      }, 15000);
      expect(appeared).toBe(true);
    });

    const cleaned = await waitUntil(async () => {
      const remaining = (await cookiesFor({ domain: "localhost" })).filter(
        (c) => c.name.startsWith("e2e_")
      );
      return remaining.length === 0;
    }, 45000);
    if (!cleaned) {
      console.log(
        "row2 diagnostics:",
        JSON.stringify(await probe(session, { kind: "diagnostics" }))
      );
    }
    expect(cleaned).toBe(true);
  }, 90000);
});

describe("row 3: TCP-partitioned third-party cookie", () => {
  it("sees and cleans the partitioned tracker cookie", async () => {
    await whileOpen(`${fixture.primary}/embed`, async () => {
      let partitioned: ProbeCookie | undefined;
      const appeared = await waitUntil(async () => {
        const all = await cookiesFor({ domain: "127.0.0.1" });
        partitioned = all.find((c) => c.name === "e2e_tracker");
        return partitioned !== undefined;
      }, 15000);
      expect(appeared).toBe(true);
      // Genuinely partitioned: carries the embedding top-level site.
      // Firefox ESR 140 writes the fixture's non-default port into it
      // (http://localhost:PORT), while 152 and later report the port-less
      // site (http://localhost); both name the embedding localhost page.
      // Real sites on default ports read the same on every version.
      expect(["http://localhost", fixture.primary]).toContain(
        partitioned?.partitionKey?.topLevelSite
      );
    });

    const cleaned = await waitUntil(async () => {
      const all = await cookiesFor({ domain: "127.0.0.1" });
      return !all.some((c) => c.name === "e2e_tracker");
    }, 45000);
    expect(cleaned).toBe(true);
  }, 90000);
});

describe("row 3: per-site partition lookup on a non-default port", () => {
  // The popup count and "Delete this site's cookies" pull a site's
  // partition bucket with one getAll per topLevelSiteCandidates() key
  // (getAllCookiesForDomain, clearCookiesForThisDomain). The fixture
  // serves on a non-default port, where Firefox ESR 140 writes the port
  // into partitionKey.topLevelSite and 152 and later do not (#432). The
  // candidates come from the extension's own builder, so this asks Firefox
  // exactly what those two paths ask it.
  it("finds the partitioned tracker through the site's candidate keys", async () => {
    // libs.ts reads the build-time browser identity at import; the bundle
    // gets it from scripts/build.ts, this node-side import from here.
    (globalThis as { __BROWSER__?: string }).__BROWSER__ = "firefox";
    const { dedupeCookies, getHostname, topLevelSiteCandidates } =
      await import("../../src/services/libs");
    const pageUrl = `${fixture.primary}/embed`;

    await whileOpen(pageUrl, async () => {
      const appeared = await waitUntil(async () => {
        const all = await cookiesFor({ domain: "127.0.0.1" });
        return all.some((c) => c.name === "e2e_tracker");
      }, 15000);
      expect(appeared).toBe(true);

      const byKey = async (topLevelSite: string): Promise<ProbeCookie[]> =>
        (
          (await probe(session, {
            kind: "getAllCookies",
            details: { firstPartyDomain: null, partitionKey: { topLevelSite } },
          })) as ProbeCookie[]
        ).filter((c) => c.name === "e2e_tracker");

      // Evidence for #432: what each key format returns on this channel.
      const evidence: Record<string, string[]> = {};
      for (const key of ["http://localhost", fixture.primary]) {
        evidence[key] = (await byKey(key)).map(
          (c) => `${c.name} @ ${c.partitionKey?.topLevelSite}`
        );
      }
      console.log("partition lookup by key:", JSON.stringify(evidence));

      const candidates = topLevelSiteCandidates(getHostname(pageUrl), pageUrl);
      const found: ProbeCookie[] = [];
      for (const topLevelSite of candidates) {
        found.push(...(await byKey(topLevelSite)));
      }
      // 152 and later answer the port-carrying key too, with the same
      // port-less cookie, so both callers must collapse the overlap.
      const counted = dedupeCookies(
        found as unknown as browser.cookies.Cookie[]
      );
      console.log(
        "candidates:",
        JSON.stringify(candidates),
        "found:",
        found.length,
        "counted:",
        counted.length
      );
      expect(counted.map((c) => c.name)).toEqual(["e2e_tracker"]);
    });

    // Leave nothing behind for the rows after this one.
    const cleaned = await waitUntil(async () => {
      const all = await cookiesFor({ domain: "127.0.0.1" });
      return !all.some((c) => c.name === "e2e_tracker");
    }, 45000);
    expect(cleaned).toBe(true);
  }, 90000);
});

describe("row 3: partitioned tracker under a kept site", () => {
  // A keep rule matches a cookie's own domain, so keeping a site does not
  // keep the third-party cookies Total Cookie Protection stores under it
  // (#490: with genius.com kept, its rapgenius.com cookies stayed).
  const keptRules = async (): Promise<string[]> => {
    const state = (await probe(session, { kind: "getState" })) as {
      lists?: Record<string, { expression: string }[]>;
    };
    return (state.lists?.default ?? []).map((e) => e.expression);
  };
  const fixtureCookieNames = async (domain: string): Promise<string[]> =>
    (await cookiesFor({ domain }))
      .map((c) => c.name)
      .filter((name) => name.startsWith("e2e_"));

  it("cleans the tracker and keeps the site's own cookies", async () => {
    await probe(session, {
      kind: "dispatch",
      action: {
        type: "ADD_EXPRESSION",
        payload: {
          expression: "localhost",
          listType: "WHITE",
          storeId: "default",
        },
      },
    });
    // The persisted copy lags the live store by the background's
    // one-second write debounce.
    const kept = await waitUntil(
      async () => (await keptRules()).some((e) => e === "localhost"),
      10000
    );
    expect(kept).toBe(true);

    try {
      await whileOpen(`${fixture.primary}/cookies`, async () => {
        const appeared = await waitUntil(
          async () => (await fixtureCookieNames("localhost")).length === 2,
          15000
        );
        expect(appeared).toBe(true);
      });
      await whileOpen(`${fixture.primary}/embed`, async () => {
        const appeared = await waitUntil(
          async () =>
            (await fixtureCookieNames("127.0.0.1")).some(
              (name) => name === "e2e_tracker"
            ),
          15000
        );
        expect(appeared).toBe(true);
      });

      const trackerCleaned = await waitUntil(
        async () => (await fixtureCookieNames("127.0.0.1")).length === 0,
        45000
      );
      if (!trackerCleaned) {
        console.log(
          "row3 kept-site diagnostics:",
          JSON.stringify(await probe(session, { kind: "diagnostics" }))
        );
      }
      expect(trackerCleaned).toBe(true);
      // The cleanup that took the tracker left what localhost itself set.
      expect((await fixtureCookieNames("localhost")).sort()).toEqual([
        "e2e_header",
        "e2e_js",
      ]);
    } finally {
      await probe(session, {
        kind: "dispatch",
        action: { type: "CLEAR_EXPRESSIONS", payload: {} },
      });
      await waitUntil(async () => (await keptRules()).length === 0, 10000);
    }

    // Leave nothing behind for the rows after this one: with the rule gone
    // the next tab close cleans localhost like any other site.
    await whileOpen(`${fixture.primary}/cookies`, async () => undefined);
    const cleaned = await waitUntil(
      async () => (await fixtureCookieNames("localhost")).length === 0,
      45000
    );
    expect(cleaned).toBe(true);
  }, 180000);
});

describe("row 3: partitioned tracker whose own site is kept", () => {
  // The other direction of #490 (#511): a rule for the tracker's own site
  // keeps the tracker's own cookies, not the ones Total Cookie Protection
  // stores under a site no rule keeps. Those are only ever sent there.
  const keptRules = async (): Promise<string[]> => {
    const state = (await probe(session, { kind: "getState" })) as {
      lists?: Record<string, { expression: string }[]>;
    };
    return (state.lists?.default ?? []).map((e) => e.expression);
  };
  const fixtureCookieNames = async (domain: string): Promise<string[]> =>
    (await cookiesFor({ domain }))
      .map((c) => c.name)
      .filter((name) => name.startsWith("e2e_"));

  it("cleans the tracker's cookie under the closed site and keeps the tracker's own", async () => {
    await probe(session, {
      kind: "dispatch",
      action: {
        type: "ADD_EXPRESSION",
        payload: {
          expression: "127.0.0.1",
          listType: "WHITE",
          storeId: "default",
        },
      },
    });
    const kept = await waitUntil(
      async () => (await keptRules()).some((e) => e === "127.0.0.1"),
      10000
    );
    expect(kept).toBe(true);

    try {
      // The tracker's own cookies, set as a site of its own.
      await whileOpen(`${fixture.thirdParty}/cookies`, async () => {
        const appeared = await waitUntil(
          async () => (await fixtureCookieNames("127.0.0.1")).length === 2,
          15000
        );
        expect(appeared).toBe(true);
      });
      // Its cookie as a frame of localhost, partitioned under localhost.
      await whileOpen(`${fixture.primary}/embed`, async () => {
        const appeared = await waitUntil(
          async () =>
            (await fixtureCookieNames("127.0.0.1")).includes("e2e_tracker"),
          15000
        );
        expect(appeared).toBe(true);
      });

      const trackerCleaned = await waitUntil(
        async () =>
          !(await fixtureCookieNames("127.0.0.1")).includes("e2e_tracker"),
        45000
      );
      if (!trackerCleaned) {
        console.log(
          "row3 kept-tracker diagnostics:",
          JSON.stringify(await probe(session, { kind: "diagnostics" }))
        );
      }
      expect(trackerCleaned).toBe(true);
      expect((await fixtureCookieNames("127.0.0.1")).sort()).toEqual([
        "e2e_header",
        "e2e_js",
      ]);
    } finally {
      await probe(session, {
        kind: "dispatch",
        action: { type: "CLEAR_EXPRESSIONS", payload: {} },
      });
      await waitUntil(async () => (await keptRules()).length === 0, 10000);
    }

    // Leave nothing behind for the rows after this one.
    await whileOpen(`${fixture.thirdParty}/cookies`, async () => undefined);
    const cleaned = await waitUntil(
      async () => (await fixtureCookieNames("127.0.0.1")).length === 0,
      45000
    );
    expect(cleaned).toBe(true);
  }, 180000);
});

describe("row 3: kept site that does not keep third-party cookies (#692)", () => {
  // Both sites kept, so #490 and #511 would keep the tracker. Unticking
  // "Keep third-party cookies stored under this site" on localhost's rule
  // (firstPartyOnly) cleans the tracker stored under localhost anyway, and
  // only that one: the tracker stored under 127.0.0.1, whose rule keeps
  // third-party cookies, stays, and so do both sites' own cookies.
  const keptRules = async (): Promise<string[]> => {
    const state = (await probe(session, { kind: "getState" })) as {
      lists?: Record<string, { expression: string }[]>;
    };
    return (state.lists?.default ?? []).map((e) => e.expression);
  };
  const fixtureCookies = async (domain: string): Promise<ProbeCookie[]> =>
    (await cookiesFor({ domain })).filter((c) => c.name.startsWith("e2e_"));
  const fixtureCookieNames = async (domain: string): Promise<string[]> =>
    (await fixtureCookies(domain)).map((c) => c.name);
  const addRule = (payload: Record<string, unknown>) =>
    probe(session, {
      kind: "dispatch",
      action: {
        type: "ADD_EXPRESSION",
        payload: { listType: "WHITE", storeId: "default", ...payload },
      },
    });

  it("cleans the tracker stored under that site and keeps the rest", async () => {
    await addRule({ expression: "localhost", firstPartyOnly: true });
    await addRule({ expression: "127.0.0.1" });
    const kept = await waitUntil(async () => {
      const rules = await keptRules();
      return rules.includes("localhost") && rules.includes("127.0.0.1");
    }, 10000);
    expect(kept).toBe(true);

    try {
      // Each site's own cookies.
      await whileOpen(`${fixture.primary}/cookies`, async () => {
        const appeared = await waitUntil(
          async () => (await fixtureCookieNames("localhost")).length === 2,
          15000
        );
        expect(appeared).toBe(true);
      });
      await whileOpen(`${fixture.thirdParty}/cookies`, async () => {
        const appeared = await waitUntil(
          async () => (await fixtureCookieNames("127.0.0.1")).length === 2,
          15000
        );
        expect(appeared).toBe(true);
      });
      // The control: localhost's cookie as a frame of 127.0.0.1, stored
      // under 127.0.0.1, whose rule keeps third-party cookies.
      await whileOpen(`${fixture.thirdParty}/embed`, async () => {
        const appeared = await waitUntil(
          async () =>
            (await fixtureCookieNames("localhost")).includes("e2e_tracker"),
          15000
        );
        expect(appeared).toBe(true);
      });
      // 127.0.0.1's cookie as a frame of localhost, stored under localhost.
      await whileOpen(`${fixture.primary}/embed`, async () => {
        const appeared = await waitUntil(
          async () =>
            (await fixtureCookieNames("127.0.0.1")).includes("e2e_tracker"),
          15000
        );
        expect(appeared).toBe(true);
      });

      const trackerCleaned = await waitUntil(
        async () =>
          !(await fixtureCookieNames("127.0.0.1")).includes("e2e_tracker"),
        45000
      );
      if (!trackerCleaned) {
        console.log(
          "row3 third-party-option diagnostics:",
          JSON.stringify(await probe(session, { kind: "diagnostics" }))
        );
      }
      expect(trackerCleaned).toBe(true);
      expect((await fixtureCookieNames("127.0.0.1")).sort()).toEqual([
        "e2e_header",
        "e2e_js",
      ]);
      // The same cleanup kept localhost's own cookies and its tracker
      // cookie stored under 127.0.0.1.
      expect((await fixtureCookieNames("localhost")).sort()).toEqual([
        "e2e_header",
        "e2e_js",
        "e2e_tracker",
      ]);
      const control = (await fixtureCookies("localhost")).find(
        (c) => c.name === "e2e_tracker"
      );
      expect(control?.partitionKey?.topLevelSite).toContain("127.0.0.1");
    } finally {
      await probe(session, {
        kind: "dispatch",
        action: { type: "CLEAR_EXPRESSIONS", payload: {} },
      });
      await waitUntil(async () => (await keptRules()).length === 0, 10000);
    }

    // Leave nothing behind for the rows after this one: with the rules gone
    // the next tab close of each site cleans its cookies, the partitioned
    // ones stored under it included.
    await whileOpen(`${fixture.primary}/cookies`, async () => undefined);
    await whileOpen(`${fixture.thirdParty}/cookies`, async () => undefined);
    const cleaned = await waitUntil(
      async () =>
        (await fixtureCookieNames("localhost")).length === 0 &&
        (await fixtureCookieNames("127.0.0.1")).length === 0,
      45000
    );
    expect(cleaned).toBe(true);
  }, 240000);
});

describe("row 13: site-data (localStorage) cleanup", () => {
  it("clears localStorage for the exact host after tab close", async () => {
    await whileOpen(`${fixture.primary}/storage`, async () => {
      const wrote = (await session.driver.executeScript(
        'return localStorage.getItem("e2e_ls");'
      )) as string | null;
      expect(wrote).toBe("1");
      // The marker-cookie machinery needs a beat to observe the site.
      await waitUntil(async () => {
        const names = (await cookiesFor({ domain: "localhost" })).map(
          (c) => c.name
        );
        return names.includes("e2e_storage_marker");
      }, 15000);
    });

    const cookiesCleaned = await waitUntil(async () => {
      const all = await cookiesFor({ domain: "localhost" });
      return !all.some((c) => c.name === "e2e_storage_marker");
    }, 45000);
    expect(cookiesCleaned).toBe(true);

    // The hostnames-scoped browsingData wipe (audit bug 5 territory):
    // the activity log shows the extension issued the wipe with localhost
    // in scope and the call succeeded.
    const wipeLogged = await waitUntil(async () => {
      const state = (await probe(session, { kind: "getState" })) as {
        activityLog?: {
          browsingDataCleanup?: { LocalStorage?: string[] };
        }[];
      };
      return (state.activityLog ?? []).some((entry) =>
        (entry.browsingDataCleanup?.LocalStorage ?? []).includes("localhost")
      );
    }, 20000);
    expect(wipeLogged).toBe(true);

    // And the storage itself is gone. The fixture serves on localhost:PORT,
    // and Gecko matches hostnames against host AND port, so a bare
    // "localhost" leaves it alone (verified on Firefox 159). The page's
    // marker cookie records the port, and the wipe names "localhost:PORT"
    // too (#574).
    // Read back on the fixture's landing page, which writes nothing.
    let left: string | null = "1";
    await whileOpen(`${fixture.primary}/read`, async () => {
      left = (await session.driver.executeScript(
        'return localStorage.getItem("e2e_ls");'
      )) as string | null;
    });
    expect(left).toBeNull();
  }, 120000);
});
