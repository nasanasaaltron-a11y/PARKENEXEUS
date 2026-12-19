# Accessibility and Browser QA — PARKENEXEUS

**Scope:** code-level accessibility hardening for Discover, Intelligence and Enterprise.
**Branch:** `qa/accessibility-browser-hardening`
**Date:** 2026-12-19

## Changes delivered

- Added a global **Skip to main content** link and a matching focusable main-content target on all three routes.
- Added a visible, high-contrast `:focus-visible` outline for links, buttons, form controls and other focusable elements.
- Added a `prefers-reduced-motion: reduce` override to suppress non-essential transitions and animations.
- Exposed both interactive map containers as named regions for assistive technology.
- Added pressed-state semantics to discovery type filters and selectable facility cards.
- Marked facility-load failures as alert content so assistive technology can announce them.
- Kept disabled planned features disabled; no fake controls or data workflows were introduced.

## Static verification

The repository content was re-read after the edits. The following source-level assertions all passed:

- Skip link points to an existing main-content target on Discover, Intelligence and Enterprise.
- Reduced-motion stylesheet rule exists.
- Keyboard focus-visible styling exists.
- Discovery filter and facility selection controls expose `aria-pressed`.
- Facility load errors expose `role="alert"`.
- Both map canvases expose named `role="region"` landmarks.

## Live preview inspection

The current integration preview returned HTTP 200 for the home and Intelligence routes. Server-rendered HTML includes the page landmarks, navigation, discovery filters, loading/error placeholders, map status and Intelligence controls.

## Remaining manual QA

This is **not** a WCAG conformance claim. A real interactive browser and assistive-technology pass remains required for:

1. Keyboard-only traversal and focus order at desktop and mobile breakpoints.
2. Screen-reader announcements for map loading, map failures, filters and result selection.
3. MapLibre keyboard pan/zoom and marker operation after client hydration.
4. Contrast measurements for all text, status colours and focus indicators.
5. 200% zoom, 320 CSS-pixel reflow and touch target sizing.
6. Cross-browser checks in Chromium, Firefox and WebKit.

The preview fetch confirms server delivery only; it does not execute client-side JavaScript or prove that the interactive map works in a real browser.

## Release boundary

No production deployment, production database migration, or merge to `main` is included.