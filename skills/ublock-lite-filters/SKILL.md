---
name: "ublock-lite-filters"
description: "Write uBlock Origin Lite custom filters to hide page elements (e.g. YouTube Shorts tab, menus). Use when the user wants a uBO Lite or uBlock filter to hide something on a site."
---

# uBlock Origin Lite custom filters

Goal: give the user a selector that works on the first try in uBO Lite's element picker.

## 1. Pin down the element
- If the request is ambiguous (e.g. "the three-dot menu" — a site can have several), check the page or ask. A screenshot from the user beats guessing.
- If the user's browser tab is available, inspect the live DOM (read_page / find / javascript tool) instead of guessing selectors from memory. Sites like YouTube change markup often.

## 2. Build the selector
- Prefer stable, meaningful attributes: `aria-label`, `href`, `title`. Example: `a[aria-label="Shorts"]`.
- Scope it with a container element so it doesn't hit other parts of the page. Example: `ytd-mini-guide-entry-renderer a[aria-label="Shorts"]`.
- `:has()` and `:has-text()` work fine in the user's uBO Lite setup — use them when they're the cleanest way to hide a whole container (e.g. `ytd-mini-guide-entry-renderer:has(a[aria-label="Shorts"])`).
- Ignore cosmetic overlay elements the user may paste from the picker, such as `yt-light-touch-feedback-shape` (YouTube's hover glow). Hiding them doesn't hide the item. Target the link/button or its container instead.
- Before handing it over, verify with `document.querySelector(selector)` on the live page when possible (not possible for `:has-text()`, which is uBO-only).

## 3. Hand it over in the right format
- **uBO Lite picker box:** give the bare selector only, **no `example.com##` prefix**. The prefix makes the picker show "Error" and greys out Create. This was the cause of the first failure, not the selector itself.
- Give one selector per filter, in its own code block, and tell the user to make one at a time: open picker → replace the top box with the selector → Preview → Create.
- Only use the full `domain.com##selector` form if the user is pasting into a filter list that expects it.

## 4. If nothing gets hidden
- Check the format first (stray `domain##` prefix in the picker box).
- Selector matched in the DOM but nothing changed → uBO Lite may not be running on that site. Tell the user to click the uBO Lite icon on the site, set filtering mode to Optimal or Complete, and reload.

## Known working (YouTube, Dec 2026, collapsed left sidebar)
- Shorts: `ytd-mini-guide-entry-renderer a[aria-label="Shorts"]`
- "…" More menu: `ytd-mini-guide-entry-renderer a[aria-label="More"]`