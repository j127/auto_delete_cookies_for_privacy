# AMO first-submission runbook

Step-by-step path from a tagged release to a listed Firefox add-on. Written for someone with no repo context; every artifact referenced is produced by CI. Do not start until the manual Firefox test matrix (docs/testing-firefox.md) has a fully recorded pass — every Firefox release needs one anyway (CONTRIBUTING.md).

## 0. Prerequisites

- A Firefox Account for the maintainer, registered on https://addons.mozilla.org (AMO) as a developer (free).
- A tagged release on GitHub: the draft created by the release workflow carries the three artifacts you need — `*_Firefox.zip`, `*_Source.zip` (and the Chrome zip, not used here). Publish or download from the draft; do not rebuild by hand.
- The add-on id `{18370def-5c02-46b5-bf90-2c8de7e67a87}` is baked into the manifest; AMO binds it to the listing at first upload. Never change it afterwards.

## 1. Channel choice

Choose **Listed** on the first upload page ("On this site"). Listed means AMO hosts, signs, reviews, and auto-updates the add-on — right for a general-audience privacy tool. (Unlisted/self-distributed would mean hosting update infrastructure ourselves; only reconsider if the listing is ever rejected on policy grounds.)

## 2. Upload the add-on

1. https://addons.mozilla.org/developers/ → "Submit a New Add-on" → "On this site".
2. Upload `Auto-Delete-Cookies-for-Privacy_<tag>_Firefox.zip`. The validator runs the same linter as `just lint_firefox`; expect 0 errors and 3 warnings, all `UNSAFE_VAR_ASSIGNMENT` innerHTML notices from the React vendor chunk. Older builds also had a `KEY_FIREFOX_ANDROID_UNSUPPORTED_BY_MIN_VERSION` warning, because Firefox for Android only gained the `data_collection_permissions` key in 142, above the desktop minimum of 140. The manifest now declares `browser_specific_settings.gecko_android` with a minimum of 142 (#534), so that warning is gone. The desktop variant went away earlier, when the desktop minimum moved to 140, the version that introduced the key on desktop.
   - The same package runs on Firefox for Android (and Fennec F-Droid, which installs from AMO too). Which platforms the listing offers is set by the "Firefox for Android" compatibility checkbox on the upload page and later on the version's page. Tick it only after the Firefox for Android check in [docs/testing-firefox.md](../../testing-firefox.md) has a recorded pass for the version.
3. "Do You Need to Submit Source Code?" → **Yes** (the bundles are built from TypeScript).

## 3. Upload the source package

1. Upload `Auto-Delete-Cookies-for-Privacy_<tag>_Source.zip` from the same release.
2. The build instructions reviewers need are inside it at `README-BUILD.md` (pinned Bun version from the `bun` line of `.tool-versions`, `bun install --frozen-lockfile`, `bun run scripts/build.ts --target firefox`). CI's `reproducible-firefox` job proves the rebuild is content-identical on every push, so the reviewer's rebuild will match.

## 4. Describe the add-on

- Fill the listing fields from [listing.md](listing.md) (name, summary, description, category Privacy & Security, license MIT, homepage/support = the GitHub repo, support email = `support@moakh.dev`).
- Privacy policy: Optional: AMO requires a privacy policy only from add-ons that transmit data, and this one transmits none (sync goes through Firefox's own storage, not the extension). The listing has none so far; `PRIVACY.md` is in the GitHub repo the listing links to. To add one anyway: it isn't on Edit Product Page; open Manage Authors & License, tick the Privacy Policy checkbox, and paste `PRIVACY.md` into the box it reveals.
- On Edit Product Page → Media, upload the listing icon and the screenshots with their captions, as the Assets section of [listing.md](listing.md) lists them. The icon is not taken from the manifest.
- Data collection section: declare **no data collected/transmitted**, consistent with the manifest's `data_collection_permissions: { required: ["none"] }` (statement text in [permissions.md](permissions.md)).

## 5. Notes for Reviewers (paste template)

> Auto-Delete Cookies for Privacy deletes cookies/site data of closed tabs; it collects nothing and makes no network requests.
>
> BUILD: the source zip contains README-BUILD.md. Toolchain is Bun (exact version pinned on the bun line of .tool-versions); `bun install --frozen-lockfile` then `bun run scripts/build.ts --target firefox` reproduces `builds/firefox/` byte-for-byte against the submitted xpi contents (bundles ship unminified on purpose; our CI re-verifies reproducibility on every push).
>
> PERMISSIONS: host access `<all_urls>` is required because the extension cleans cookies for whatever sites the user closes; per-permission justifications: [paste the relevant lines from permissions.md].
>
> The extension is a maintained, MV3 successor to the unmaintained Cookie AutoDelete (same MIT license, credited in every file header).

## 6. Review and replies

- First listed review commonly takes from a day to a few weeks; watch the email tied to the Firefox Account and the developer hub message center, and answer reviewer questions in the submission thread (replies re-queue the review, so answer completely in one message).
- If the reviewer requests changes: fix on a branch, merge to main per repo rules, tag a new patch release, and upload the new zip + source zip as a **new version** on the existing listing — never a new listing (the id binds them).

## 7. After approval

- Verify the listing page shows the right screenshots, policy, and localized summaries.
- Tag-driven releases continue to produce matched Firefox/source zips; each future version upload repeats steps 2–3 and 5. The listing copy persists between versions, so step 4 is needed only when something changed: re-paste the description and summary when [listing.md](listing.md) changed since the last upload, and, if the listing has a privacy policy, re-paste it when `PRIVACY.md` changed, because AMO keeps its own copy of both.
- Record the AMO listing URL in the repo README once live.
