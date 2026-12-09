# AMO listing copy

Everything the addons.mozilla.org "Describe Add-on" pages ask for. Permission justifications and the data-collection declaration live in [permissions.md](permissions.md); the submission steps live in [runbook.md](runbook.md).

## Name

> Auto-Delete Cookies for Privacy

## Summary (250-char limit)

> Automatically deletes cookies and site data when you close tabs, except for sites that you mark as safe. Container-aware: each Firefox container can have its own keep list.

(The first sentence matches `extensionDescription` in the locale files; the other 31 locale values can seed per-locale summaries.)

## Description

AMO renders limited HTML; paste as plain text with blank-line paragraphs:

```text
Auto-Delete Cookies for Privacy cleans up after your tabs: when you close a site's tabs, its cookies and site data are deleted automatically — except for the sites you mark as safe.

HOW IT WORKS
• Close a site's tabs and, after a short grace period you control, its cookies are gone.
• Clean the rest of a site's footprint too (on unless you turn it off): IndexedDB, LocalStorage, service workers, and plugin data. (Firefox doesn't let extensions clear a single site's cache, Cache Storage, or file-system storage, so those stay on Firefox; its own "Clear cookies and site data" in the padlock menu removes them.)
• Keep lists protect the sites you choose: keep a site's data permanently, or only until the browser closes.
• A keep rule can keep just some of a site's cookies, by name or by pattern (auth_* keeps every cookie whose name starts with auth_).
• A keep rule can also delete the third-party cookies that embedded content (a video player, a sign-in button) stores under that site, while each site's own cookies stay.
• Optional sync (off by default) keeps your keep list and cleaning settings the same on every desktop Firefox signed in to your Mozilla account. Container lists stay on each device.
• Nothing is cleaned automatically until you switch automatic cleaning on — and manual cleaning works even while it is off.

BUILT FOR FIREFOX
• Container-aware: see the active tab's container in the popup, and give every Firefox container its own keep list — or manage one shared list, your choice.
• Works with Total Cookie Protection: partitioned third-party cookies are found and cleaned with everything else.
• Works with First-Party Isolation profiles, and still cleans up isolated leftovers after you turn FPI off.
• Private-browsing keep lists work as advertised, and private domains never appear in the activity log.

ON FIREFOX FOR ANDROID
• Firefox's own "Delete browsing data on quit" has no exceptions. Use the keep list instead: turn on automatic cleaning, keep the sites you want to stay signed in to, and turn on "Clean restored tabs on startup" (under Advanced mode). Everything else, partitioned cookies included, is cleared when its tab closes and again each time Firefox starts.
• Important: in Firefox's settings, leave "Cookies and site data" unselected under "Delete browsing data on quit". Otherwise Firefox deletes the cookies of the sites you kept too.
• Containers and the right-click menu are not available on Android, and neither is sync: Firefox for Android doesn't sync extension data with your Mozilla account.

THE POPUP
• Pause automatic cleaning from the popup for an hour, until the browser restarts, or until you turn it back on.
• See how many cookies the current site has set, and inspect what else it stores on your device.
• Clean the current site's data, or run a full cleanup, with one click.
• Add the current site to your keep list without leaving the page.
• Filter a long cookie list, and in advanced mode delete a single cookie.
• On desktop, optional keyboard shortcuts for the same actions: clean up, keep the current site, or turn automatic cleaning on and off. None is set until you assign it.

PRIVATE BY DESIGN
• Deletes data, collects none: no analytics, no telemetry, no accounts, and no network requests.
• Everything is processed and stored locally in your browser. Optional sync goes through your own browser account, and the developer never receives your data.
• Open source: https://github.com/j127/auto_delete_cookies_for_privacy

SWITCHING FROM COOKIE AUTODELETE?
Auto-Delete Cookies for Privacy is a maintained successor to the unmaintained Cookie AutoDelete. Import your existing Cookie AutoDelete settings export on the Import / Export page: your lists carry over, container lists included.

DETAILS
• Manifest V3; Firefox 140 (ESR) or newer on desktop, and Firefox for Android 142 or newer. Containers and the right-click menu are desktop only, because Firefox for Android has neither.
• Available in 32 languages.
• Optional cleanup log, statistics, and notifications.
```

## Categories and metadata

- Category: Privacy & Security.
- License: MIT (matches the repo LICENSE).
- Support site / homepage: the GitHub repo URL.
- Support email: `support@moakh.dev`, so people without a GitHub account can reach us. It is the address the extension's Support page shows.
- Privacy policy: Optional: AMO requires a privacy policy only from add-ons that transmit data, and this one transmits none (sync goes through Firefox's own storage, not the extension). The listing has none so far; `PRIVACY.md` is in the GitHub repo the listing links to. To add one anyway: it isn't on Edit Product Page; open Manage Authors & License, tick the Privacy Policy checkbox, and paste `PRIVACY.md` into the box it reveals.
- Tags: cookies, privacy, containers, cleaner.
- Compatibility: Firefox, and Firefox for Android once its check in [docs/testing-firefox.md](../../testing-firefox.md) has a recorded pass (see [runbook.md](runbook.md), step 2). The manifest declares both minimums: 140 on desktop, 142 on Android.

## Assets

### Icon

Upload `extension/icons/icon_128.png` as the listing icon on Edit Product Page → Media. AMO does not take the listing icon from the manifest: without the upload the listing shows AMO's default puzzle-piece icon.

### Screenshots

Upload these from `docs/store/screenshots/firefox/` on Edit Product Page → Media, in this order, and paste each caption into the screenshot's caption field. All are 1280×800 PNGs of the real Firefox build (popup, Protection, Saved sites and Overview), each in the light and the dark theme.

| File                                                                      | Caption                                                                                            |
| ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| [01-popup.png](../screenshots/firefox/01-popup.png)                       | The popup shows the site's container and what the site stores, and keeps its cookies in one click. |
| [01-popup-dark.png](../screenshots/firefox/01-popup-dark.png)             | The popup shows the site's container and what the site stores, and keeps its cookies in one click. |
| [02-protection.png](../screenshots/firefox/02-protection.png)             | Give each Firefox container its own keep list from the Protection page.                            |
| [02-protection-dark.png](../screenshots/firefox/02-protection-dark.png)   | Give each Firefox container its own keep list from the Protection page.                            |
| [03-saved-sites.png](../screenshots/firefox/03-saved-sites.png)           | Saved sites holds a separate keep list for each container, next to the Default and Private lists.  |
| [03-saved-sites-dark.png](../screenshots/firefox/03-saved-sites-dark.png) | Saved sites holds a separate keep list for each container, next to the Default and Private lists.  |
| [04-overview.png](../screenshots/firefox/04-overview.png)                 | The Overview counts the cookies deleted so far and lists what is new in each release.              |
| [04-overview-dark.png](../screenshots/firefox/04-overview-dark.png)       | The Overview counts the cookies deleted so far and lists what is new in each release.              |

The captions also live in `e2e/helpers/store_screenshots.ts`, and a unit test keeps the two in step. To refresh the set for a new release, run the "Store screenshots" workflow from the Actions tab (it runs `just store_screenshots_firefox` on Linux, on the Firefox release that CI tests), download its `firefox-store-screenshots` artifact, look at every image, and commit the ones that changed. Firefox started from some macOS 27 terminals cannot open its profile (#465), so the workflow is the dependable way to take them.

The Chrome Web Store screenshots in `docs/store/screenshots/` are a separate set and are not uploaded to AMO.
