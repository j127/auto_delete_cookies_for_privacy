# Chrome Web Store listing copy and assets

Everything the "Store listing" tab of the CWS dashboard asks for. Privacy-tab answers live in [permissions.md](permissions.md).

## Short description (132-char limit)

Use the same string as the manifest description (`extensionDescription` in `extension/_locales/en/messages.json`):

> Automatically deletes cookies and site data when you close tabs, except for sites that you mark as safe.

The other 31 locale values are already in the locale files and within the limit, so per-locale store listings can reuse them verbatim.

## Detailed description

Paste as plain text — the CWS field renders no markdown:

```text
Auto-Delete Cookies for Privacy cleans up after your tabs: when you close a site's tabs, its cookies and site data are deleted automatically — except for the sites you mark as safe.

HOW IT WORKS
• Close a site's tabs and, after a short grace period you control, its cookies are gone.
• Clean the rest of a site's footprint too (on unless you turn it off): cache, IndexedDB, LocalStorage, service workers, and plugin data, along with Cache Storage and file-system storage.
• Keep lists protect the sites you choose: keep a site's data permanently, or only until the browser closes.
• A keep rule can keep just some of a site's cookies, by name or by pattern (auth_* keeps every cookie whose name starts with auth_).
• A keep rule can also delete the third-party cookies that embedded content (a video player, a sign-in button) stores under that site, while each site's own cookies stay.
• Optional sync (off by default) keeps your keep list and cleaning settings the same on every device where your browser is signed in to the same account.
• Nothing is cleaned automatically until you switch automatic cleaning on — and manual cleaning works even while it is off.

THE POPUP
• Pause automatic cleaning from the popup for an hour, until the browser restarts, or until you turn it back on.
• See how many cookies the current site has set, and inspect what else it stores on your device (local storage, databases, caches, service workers).
• Clean the current site's data, or run a full cleanup, with one click.
• Add the current site to your keep list without leaving the page.
• Filter a long cookie list, and in advanced mode delete a single cookie.
• Optional keyboard shortcuts for the same actions: clean up, keep the current site, or turn automatic cleaning on and off. None is set until you assign it.

PRIVATE BY DESIGN
• Deletes data, collects none: no analytics, no telemetry, no accounts, and no network requests.
• Everything is processed and stored locally in your browser. Optional sync goes through your own browser account, and the developer never receives your data.
• Open source: https://github.com/j127/auto_delete_cookies_for_privacy

SWITCHING FROM COOKIE AUTODELETE?
Auto-Delete Cookies for Privacy is a maintained successor to the unmaintained Cookie AutoDelete, rebuilt for Manifest V3 Chromium. Import your existing Cookie AutoDelete settings export on the Import / Export page and your lists carry over (container lists fold into the default list, since Chromium has no containers).

DETAILS
• Manifest V3; Chrome 120 or newer. Works in Chrome, Brave, Edge, and other Chromium browsers.
• Available in 32 languages.
• Optional cleanup log, statistics, and notifications.
```

## Assets

| Asset                      | File                                 | Dashboard field                    |
| -------------------------- | ------------------------------------ | ---------------------------------- |
| Screenshot (1280x800)      | `screenshots/01-popup.png`           | Store listing → Screenshots        |
| Screenshot (1280x800)      | `screenshots/02-settings.png`        | Store listing → Screenshots        |
| Screenshot (1280x800)      | `screenshots/03-overview.png`        | Store listing → Screenshots        |
| Screenshot (1280x800)      | `screenshots/04-popup-dark.png`      | Store listing → Screenshots        |
| Screenshot (1280x800)      | `screenshots/05-settings-dark.png`   | Store listing → Screenshots        |
| Screenshot (1280x800)      | `screenshots/06-overview-dark.png`   | Store listing → Screenshots        |
| Small promo tile (440x280) | `screenshots/promo-tile-440.png`     | Store listing → Small promo tile   |
| Marquee tile (1400x560)    | `screenshots/marquee-1400.jpg`       | Store listing → Marquee promo tile |
| Store icon (128x128)       | `../../extension/icons/icon_128.png` | Uploaded with the package          |

Screenshots were captured from the real UI at 1280x800 with the extension state mocked to show a populated popup inspector and the Protection settings page — 01–03 in the light theme, 04–06 the same views in the dark theme. The CWS accepts at most five screenshots, so pick (a good default: 01, 02, 04, 05, 03).

## Icon legibility

`icon_128.png` was checked against the store's light (#ffffff) and dark (#292a2d) listing backgrounds — the red prohibition ring keeps its contrast on both, and the transparent padding does not clip. No rework needed.
