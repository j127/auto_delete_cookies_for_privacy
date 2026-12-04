/**
 * Part of Auto-Delete Cookies for Privacy, a fork of Cookie AutoDelete.
 * Copyright (c) 2026 j127. Licensed under MIT (see LICENSE).
 */
import { readFileSync } from "fs";

import {
  buildMode,
  bundleDefines,
  developmentMarkers,
} from "../../scripts/bundle_mode";

// Until #640 the build defined only __BROWSER__, Bun.build inlined
// "development" for process.env.NODE_ENV, and every release shipped React's
// development build and Redux Toolkit's per-dispatch checks.

describe("buildMode", () => {
  it("is production for a one-shot build", () => {
    expect(buildMode([])).toBe("production");
  });

  it("is production for the Firefox target", () => {
    expect(buildMode(["--target", "firefox"])).toBe("production");
  });

  it("is development in watch mode", () => {
    expect(buildMode(["--watch"])).toBe("development");
    expect(buildMode(["--target", "firefox", "--watch"])).toBe("development");
  });
});

describe("bundleDefines", () => {
  it("defines process.env.NODE_ENV as the mode", () => {
    expect(bundleDefines("chrome", "production")).toMatchObject({
      "process.env.NODE_ENV": '"production"',
    });
    expect(bundleDefines("firefox", "development")).toMatchObject({
      "process.env.NODE_ENV": '"development"',
    });
  });

  it("keeps the browser identity", () => {
    expect(bundleDefines("chrome", "production").__BROWSER__).toBe('"chrome"');
    expect(bundleDefines("firefox", "production").__BROWSER__).toBe(
      '"firefox"'
    );
  });

  it("defines nothing else", () => {
    expect(Object.keys(bundleDefines("chrome", "production")).sort()).toEqual(
      ["__BROWSER__", "process.env.NODE_ENV"].sort()
    );
  });
});

describe("developmentMarkers", () => {
  // Shaped like Bun's unminified output: a path comment heads each bundled
  // CommonJS module.
  const productionBundle = [
    "// node_modules/react/cjs/react.production.js",
    "var require_react_production = __commonJS((exports) => {",
    '  var REACT_ELEMENT_TYPE = Symbol.for("react.transitional.element");',
    "});",
    "// node_modules/scheduler/cjs/scheduler.production.js",
    "var require_scheduler_production = __commonJS((exports) => {});",
  ].join("\n");

  it("finds nothing in a production bundle", () => {
    expect(developmentMarkers(productionBundle)).toEqual([]);
  });

  it("finds every bundled development module", () => {
    const bundle = [
      "// node_modules/react/cjs/react.development.js",
      "var require_react_development = __commonJS(() => {});",
      "// node_modules/react-dom/cjs/react-dom-client.development.js",
      "var require_react_dom_client_development = __commonJS(() => {});",
    ].join("\n");
    expect(developmentMarkers(bundle)).toEqual([
      "// node_modules/react/cjs/react.development.js",
      "// node_modules/react-dom/cjs/react-dom-client.development.js",
    ]);
  });

  it("ignores a development.js name that is not a module heading", () => {
    expect(
      developmentMarkers('const note = "see react.development.js";')
    ).toEqual([]);
  });

  it("finds Redux Toolkit's development-only middleware", () => {
    const bundle = [
      "throw new Error(`A state mutation was detected between dispatches`);",
      "console.error(`A non-serializable value was detected in an action`);",
    ].join("\n");
    expect(developmentMarkers(bundle)).toEqual([
      "A state mutation was detected",
      "A non-serializable value was detected",
    ]);
  });

  it("lists a repeated marker once", () => {
    const bundle = [
      "// node_modules/react/cjs/react.development.js",
      "// node_modules/react/cjs/react.development.js",
      "A state mutation was detected",
      "A state mutation was detected",
    ].join("\n");
    expect(developmentMarkers(bundle)).toEqual([
      "// node_modules/react/cjs/react.development.js",
      "A state mutation was detected",
    ]);
  });
});

describe("scripts/build.ts", () => {
  const source = readFileSync(
    new URL("../../scripts/build.ts", import.meta.url),
    "utf8"
  );

  it("takes its mode and defines from bundle_mode", () => {
    expect(source).toContain("const mode = buildMode(args);");
    expect(source).toContain(
      "define: bundleDefines(target as BuildTarget, mode),"
    );
  });

  it("checks production bundles for development-only code", () => {
    expect(source).toMatch(
      /if \(mode === "production"\) \{[\s\S]*?developmentMarkers\(/
    );
  });
});
