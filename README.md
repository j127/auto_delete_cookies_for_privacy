# Auto-Delete Cookies for Privacy

This is a browser extension for Chrome, Brave, and Firefox that automatically deletes cookies and other site data when you close tabs, except for sites that you mark as safe.

## Install

- **Chrome, Brave, and other Chromium browsers** -- [Chrome Web Store](https://chromewebstore.google.com/detail/auto-delete-cookies-for-p/ghnodpmkiilfdelcloblidoeecblgbfp)
- **Firefox, on desktop and Android** -- [addons.mozilla.org](https://addons.mozilla.org/firefox/addon/autodelete-cookies-for-privacy/)

## Why use it

- **Moving from Cookie AutoDelete is easy:** it imports Cookie AutoDelete's keep-list and settings exports, and the settings keep the same names
- **Light on your computer:** in testing with 250 tabs whose titles changed every second, version 1.4.2 used about as much CPU as Firefox with no extension installed, and its background page unloads when it's idle
- **Actively maintained:** regular releases, and bug reports usually get a reply within a day or two
- **Built for Manifest V3** on Chrome, Brave, and Firefox, including Firefox for Android 142 or newer
- **Separate keep lists for each Firefox container**, plus a Private list for private windows
- **Keep until browser closes:** stay signed in to a site for this session only
- **Cleans more than cookies:** LocalStorage, IndexedDB, service workers, and cache where the browser allows it, plus partitioned third-party cookies
- **Fine-grained control:** wildcard and regular-expression rules, keeping only some of a site's cookies, and deleting single cookies from the popup
- **Optional sync** of your keep list and settings through your browser's own account, off by default
- **Optional keyboard shortcuts** for cleaning, pausing, and keeping sites
- **No data collection** and no network requests; open source under the MIT license

**Auto-Delete Cookies for Privacy** is based on Cookie-AutoDelete, but it works with Manifest v3, and it has some new features too. It also fixes some silent bugs that are found in the older Cookie-AutoDelete extension and some of the other forks.

## What it does

- Deletes cookies (and other site data) from a site shortly after its last tab closes
- Two kinds of keep rules: **Keep** (never cleaned) and **Keep until browser closes**
- Clears other leftovers too, unless you turn that off: LocalStorage, IndexedDB, cache, service workers, plugin data
- One-click manual cleanup for the current site from the popup or right-click menu
- Turn automatic cleaning off from the popup for an hour, until the browser restarts, or until you turn it back on; you can also give it a keyboard shortcut on your browser's extension shortcuts page (`chrome://extensions/shortcuts`, or Firefox's Add-ons page → gear → Manage Extension Shortcuts). The same page lists optional shortcuts for Clean now, Clean now including open tabs, Delete this site's cookies, Keep this site, and Keep this site until the browser closes. None of them has a key until you pick one
- Toolbar badge shows how many cookies the current site has set
- Keep rules support wildcards and regular expressions, and can be exported/imported as files
- In advanced mode, delete a single cookie from the popup's list of the site's cookies; a list of 10 or more cookies gets a filter box
- A rule can keep just some of a site's cookies, by name or by pattern (`auth_*` keeps every cookie whose name starts with `auth_`; `\*` is a literal asterisk). Older versions and Cookie AutoDelete read `auth_*` as one literal name, so a rule with patterns imported there cleans those cookies instead of keeping them
- A rule keeps its own site's cookies, not the third-party cookies other sites store under it. Firefox stores the cookies of embedded content (a video player, a sign-in button) separately for each site you visit (Total Cookie Protection), and Chrome does the same for partitioned cookies (CHIPS). Such a cookie is kept only while both its own site and the site it is stored under are kept, and a rule can delete them even then: untick "Keep third-party cookies stored under this site" in the options of the site they are stored under. That site's own cookies stay, including the ones it stores under itself. Older versions and Cookie AutoDelete ignore this option, so a rule with it imported there keeps those cookies
- Each Firefox container can have its own keep rules. Brave's containers aren't visible to extensions, but with site data cleaning on (the default), closing a site still cleans it in every Brave container, and one keep list covers all of them
- Optional sync (off by default) keeps the Default keep list and the cleaning settings the same on every device signed in to the same browser account: Chrome with Chrome, desktop Firefox with desktop Firefox. The Private list, container lists, and the automatic-cleaning switch stay on each device. Your browser carries the data through its own sync service; the extension still makes no network requests

### What the browser won't let it clear

On Chrome and Brave, Cache Storage (the Cache API) is cleared together with service workers, and file-system storage (the origin private file system) together with IndexedDB. Firefox gives extensions no way to delete those two for a single site, and it can only clear its cache for the whole browser, so on Firefox all three stay behind after a cleanup. To remove them for one site, click the padlock in the address bar and choose "Clear cookies and site data…" (this also deletes the site's cookies). The Firefox side is tracked in Mozilla's [bug 1526246](https://bugzilla.mozilla.org/show_bug.cgi?id=1526246) (Cache API) and [bug 1535763](https://bugzilla.mozilla.org/show_bug.cgi?id=1535763) (clearing all of a site's storage).

On Chrome and Edge, a site can stay in the browser's site data list (`chrome://settings/content/all`) at about 100 bytes with no cookies after a cleanup. That is usually Private State Tokens: anti-fraud tokens some sites store, designed so they can't be used to track you across sites. Chrome gives extensions no way to delete them: none of the `browsingData` API's data types covers them, so only the browser's own deletion does. To remove them, click the trash icon next to the site in that list, or use Delete browsing data (Ctrl+Shift+Delete, or Cmd+Shift+Delete on a Mac). Sites issue these tokens only some of the time, so the leftover can come and go. To check, open DevTools → Application → Private state tokens.

Edge can also keep a small record of about 100 bytes for each address of a site, again with no cookies listed. Extensions can only delete it with the `browsingData` API's `cookies` type, which removes the cookies of the whole site, every subdomain included, so the extension does that only once none of the site's cookies are left. While a keep rule holds some of a site's cookies, the record stays on the site's other addresses: with a rule for `accounts.google.com`, for example, `mail.google.com` and `www.google.com` can stay listed at 100 bytes. To remove one, open Edge's Settings → Privacy, search, and services → Cookies → See all cookies and site data, expand the site, and click the trash icon next to that address. That deletes only that address's data, so the kept cookies stay. "Remove all" at the top of the list would delete them too.

### Firefox for Android

The Firefox build also runs on Firefox for Android 142 or newer, and on rebuilds of it such as Fennec F-Droid. A few things work differently there, because Firefox for Android gives extensions less to work with:

- There are no containers and no right-click menu, so those settings are hidden. There are no keyboard shortcuts either; use the switch in the popup.
- Firefox for Android doesn't sync extension data with the Mozilla account, so the sync setting is hidden too.
- There are no windows, so the Private keep list (sites kept in private tabs) is erased when the last private tab closes, and when Firefox starts with no private tab open, rather than when the last private window closes.
- After a restart, Firefox only tells extensions about the tabs it has loaded again. So that sites in tabs you haven't opened yet don't get logged out, the extension remembers which sites were open and keeps their cookies until you open and close those tabs again. A tab closed from the tab tray without ever being opened keeps its site's cookies until the next "Clean now, including open tabs".

#### Recommended setup: the Keep list instead of "Delete browsing data on quit"

Firefox for Android's "Delete browsing data on quit" is all or nothing: it has no exceptions for sites you want to stay signed in to. The Keep list can do that job instead: sites you keep keep their cookies, and everything else is cleared, including the third-party cookies Firefox partitions under the sites you visit (one of those survives only when its own site is kept too, and not even then if you untick "Keep third-party cookies stored under this site" on the site it is stored under).

1. In Firefox, open Settings → "Delete browsing data on quit" and make sure "Cookies and site data" is **not** selected (or turn the whole option off). If Firefox deletes cookies on quit, it deletes the cookies of the sites you kept too, and the Keep list can't bring them back.
2. In the extension's settings, turn on "Clean automatically" on the Protection page.
3. Keep the sites you want to stay signed in to: open the site, open the extension from Firefox's menu, and press "Keep cookies for this site".
4. To clear everything else every time Firefox starts, as "Delete browsing data on quit" would, turn on "Advanced mode", then check that "Session keep rules" is on (the startup cleanup only runs while it is) and turn on "Clean restored tabs on startup". With that on, sites in tabs you left open are cleaned at startup too, unless you keep them; with it off, the extension leaves the sites of open tabs alone, as described above.

Closing a site's last tab then cleans it after the grace period unless you keep it, and each start of Firefox cleans every site that isn't kept.

## Manual install

If you can't use the store links at the top, download the zip for your browser from the [latest release](https://github.com/j127/auto_delete_cookies_for_privacy/releases/latest).

- Chromium: unzip the `_Chrome.zip` build, then open `chrome://extensions`, enable Developer mode, and use "Load unpacked" on the folder
- Firefox: open `about:debugging#/runtime/this-firefox`, choose "Load Temporary Add-on", and pick the `_Firefox.zip` build

## Usage

1. Mark the sites whose cookies you want to keep as **Keep**, or **Keep until browser closes** if they should only survive the session
2. Turn on automatic cleaning (in the settings page, or the toggle in the popup)
3. Browse normally -- cleanup runs by itself a few seconds after you close a site's last tab

## Support

If anything doesn't work or you have feature requests, please [create an issue](https://github.com/j127/auto_delete_cookies_for_privacy/issues), and I'll try to get it fixed within 48 hours.

## Development

Requirements: [Bun](https://bun.sh/), [Node.js](https://nodejs.org/) and [just](https://github.com/casey/just). The exact Bun version and the Node line are set in [.tool-versions](.tool-versions); [CONTRIBUTING.md](CONTRIBUTING.md) explains how to install them.

- `just install` - Install all dependencies
- `just dev` - Watch mode: rebuilds bundles into `/extension` on change, with the development builds of React and Redux Toolkit
- `just build` - One-shot production build
- `just check` - Type-check
- `just lint` - Lint
- `just test` - Run the test suite
- `just package_zip` - Build and zip the extension into `/builds`
- `just ci` - Everything the main CI job runs, in the same order

Load `/extension` as an unpacked extension to test.

Contribution guidelines (branch rules, test expectations): [CONTRIBUTING.md](CONTRIBUTING.md).

## Privacy

This extension doesn't collect any data. There isn't any tracking. See the [Privacy Policy](PRIVACY.md) for details.

## Internationalization

The extension ships localized in 30+ languages.

## License

MIT. Original work copyright (c) 2017-2022 Kenny Do and CAD Team; fork modifications copyright (c) 2026 j127. See [LICENSE](LICENSE).

**Auto-Delete Cookies for Privacy** is a fork of [Cookie AutoDelete (CAD)](https://github.com/Cookie-AutoDelete/Cookie-AutoDelete) which was removed from the Chrome Web Store when Manifest V2 support ended (attribution in [LICENSE](LICENSE)). It has been rebuilt for Manifest V3, along with other changes.
