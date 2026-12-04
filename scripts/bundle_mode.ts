/**
 * Part of Auto-Delete Cookies for Privacy, a fork of Cookie AutoDelete.
 * Copyright (c) 2026 j127. Licensed under MIT (see LICENSE).
 */

/**
 * Build mode for scripts/build.ts: whether the bundles carry the
 * development or the production builds of React and Redux Toolkit.
 *
 * Both libraries pick their build from process.env.NODE_ENV, and Bun.build
 * inlines "development" when nothing defines it. Until #640 nothing did, so
 * every release shipped React's development build in the popup and the
 * settings page, and the background ran Redux Toolkit's immutability and
 * serializability checks, which walk the whole state, on every dispatch.
 */

export type BuildTarget = "chrome" | "firefox";
export type BuildMode = "development" | "production";

/**
 * `--watch` (`just dev`) keeps the development builds and their warnings
 * for working on the code. Every one-shot build is a production build:
 * that is what gets packaged, tested end to end and uploaded to the stores.
 */
export function buildMode(args: readonly string[]): BuildMode {
  return args.includes("--watch") ? "development" : "production";
}

/** Compile-time constants for Bun.build's `define`. */
export function bundleDefines(
  target: BuildTarget,
  mode: BuildMode
): Record<string, string> {
  return {
    // Compile-time browser identity; consumed by
    // src/services/browser-capabilities.ts (declared in
    // src/typings/build-defines.d.ts, mirrored for tests in
    // vitest-setup.ts).
    __BROWSER__: JSON.stringify(target),
    // Read by React, React DOM, the scheduler, use-sync-external-store and
    // Redux Toolkit to choose their build (see the note at the top).
    "process.env.NODE_ENV": JSON.stringify(mode),
  };
}

/**
 * Text only the development builds of the bundled libraries contain. A
 * production bundle with any of it in carries a development build after
 * all: a dependency that chooses its build some other way, or a define that
 * stopped reaching it.
 */
const DEVELOPMENT_MARKERS: readonly RegExp[] = [
  // Bun's unminified output heads every bundled CommonJS module with a
  // comment naming its file, and React, React DOM, the scheduler and
  // use-sync-external-store each ship cjs/*.development.js beside
  // cjs/*.production.js.
  /^\/\/ \S+\.development\.js$/gm,
  // The messages of Redux Toolkit's development-only middleware.
  /A state mutation was detected/g,
  /A non-serializable value was detected/g,
];

/**
 * The development-only text in one bundle, each distinct match once, in
 * the order the markers are listed. Empty for a clean production bundle.
 */
export function developmentMarkers(code: string): string[] {
  const found = DEVELOPMENT_MARKERS.flatMap(
    (marker) => code.match(marker) ?? []
  );
  return [...new Set(found)];
}
