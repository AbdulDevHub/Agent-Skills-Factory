# Motion

Load for Animate mode, or when a build adds transitions. SKILL.md section 4 (Motion) is the rule; this file is how.

## Contents
- Decide first (purpose, register, motion plan)
- Timing and easing
- Properties
- Patterns
- Interaction rules
- Reduced motion
- Libraries and check

## Decide first

Motion is a budget. Spend it where it explains something:
- **Feedback**: a press, a toggle, a save, a copy.
- **State change**: open and close, expand and collapse, show and hide, loading to loaded.
- **Spatial continuity**: where a panel came from, where an item went, which way navigation moved.
- **Attention**: one signature moment that draws the eye to the page's single job.

Gate by frequency first (from Emil Kowalski's skills): ask how often users see it. Keyboard-initiated actions and anything used 100+ times a day get no animation. Tens of times a day (hover, list navigation) get almost none. Delight is for rare or first-time moments.

Cut anything that is only decoration. One orchestrated moment lands harder than many scattered effects, and extra animation is itself an AI tell.

Register:
- **Brand**: one rehearsed entrance (hero, headline, key image) can be part of the voice. Fade-and-rise on every scrolled section is the saturated default: do not.
- **Product**: 150 to 250 ms, state changes only, no page-load choreography; users are mid-task.

Before building, write a short motion plan: the one signature moment (if any), which interactions get feedback, which state changes get transitions, and the durations and easing token.

## Timing

| Duration | Use |
|---|---|
| 100 to 150 ms | Instant feedback: press, toggle, colour change |
| 150 to 250 ms | Small state changes: hover, tooltip, menu open |
| 250 to 300 ms | Larger changes: drawer, dialog, accordion |
| Up to 500 ms | Brand entrances only, once per page |

- Exits run at about 75% of the entrance duration, and leave the way they came in (a toast that entered from the bottom exits to the bottom).
- Asymmetric: slow where the user decides (hold-to-confirm, about 2 s, linear), snappy where the system responds (about 200 ms, ease-out).
- Feedback over 500 ms feels laggy. Under about 80 ms feels instant.
- Stagger list items 30 to 50 ms apart and cap the total (10 items at 50 ms = 500 ms; past that, shorten the step or stagger only the first few). Use a custom property: `animation-delay: calc(var(--i, 0) * 40ms)`.
- One shared set of duration and easing tokens for the whole UI so everything moves with the same rhythm.

## Easing

```css
--ease-out: cubic-bezier(0.23, 1, 0.32, 1);       /* default: entrances, exits and most transitions */
--ease-out-strong: cubic-bezier(0.16, 1, 0.3, 1); /* decisive, for larger moves */
```

Exits use ease-out too; there is no ease-in token. No ease-in-out for on-screen movement. No bounce, no elastic overshoot, no `linear` for UI movement (linear is fine for spinners, progress and hold-to-confirm). The one exception: a subtle spring is allowed for drag-to-dismiss.

## Properties

Movement and reveals animate `transform` (translate, scale, rotate) and `opacity` only. They run on the compositor and do not cause layout. State colour fades (background, border, text colour on hover or focus) are fine; they are not movement.
- Moving or resizing: translate and scale, not top, left, width or height.
- Expanding to an unknown height (accordions): do not animate `height`. Use a FLIP technique (measure the start and end, then animate a transform) or let the panel open instantly and fade its content in.
- Never from nothing: enter from `scale(0.95)` (never below 0.9) plus `opacity: 0`, not from `scale(0)`.
- Never `transition: all`; list the properties. Use transitions, not keyframes, for UI that can fire twice (toasts, toggles, rapid triggers), because a transition retargets mid-flight.
- Press feedback: `scale(0.97)` on active, back to 1 on release.
- Fades should go fully to 0 or stay visible; do not leave elements lingering at low opacity.
- `will-change` only on elements about to animate (on hover or an `.is-animating` class), never page-wide.

## Patterns

- **Hover**: a colour fade, or `translateY(-1px)`, 150 ms. Never the only way to reveal something. Put hover styles and motion inside `@media (hover: hover) and (pointer: fine)` so touch taps do not stick. Add `-webkit-tap-highlight-color: transparent` where the control draws its own pressed state.
- **Menus and popovers**: fade plus a small scale (0.95 → 1), with `transform-origin` at the trigger. Tooltips too; once one tooltip is open, its neighbours open instantly. Modals stay centred.
- **Crossfades**: if a crossfade reads as two overlapping objects, add `filter: blur(2px)` during it. Keep blur under 20 px (Safari cost).
- **Dialogs and drawers**: backdrop fades; panel scales in from its trigger or slides from its edge. Move focus inside; return it on close.
- **Tabs**: slide the indicator with transform; crossfade the content.
- **Lists**: new items fade and slide in a few pixels; removed items fade out, then the gap closes.
- **Loading**: skeleton with a gentle shimmer for content; a progress bar when the duration is known.
- **Success and error**: a colour transition plus an icon; a short shake only for a rejected input, and only when reduced motion is off.
- **Scroll-triggered reveals**: use `IntersectionObserver` and unobserve after the first run. The content must be visible without the animation: render it visible, then enhance. A reveal gated on a class can leave a section blank in background tabs and headless renderers.
- **Navigation direction**: forward moves left or up, back moves right or down; keep it consistent.

## Interaction rules (adapted from ui-ux-pro-max section 7)

- Never block input during an animation; a new tap or key press interrupts the current one immediately.
- Rapid state changes cancel or replace the running animation and set the final state explicitly; correctness never depends on an `animationend` or `transitionend` event.
- Match loading feedback to the expected wait: no indicator that flashes for near-instant work, no unexplained long wait.
- One or two animated elements per view at a time.
- Motion must not shift layout or cause layout shift (CLS).
- Drag, swipe and pinch track the pointer in real time.
- Parallax only when subtle, and never with reduced motion on.

## Reduced motion

Required on every project.

```css
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
    scroll-behavior: auto !important;
  }
}
```

Where motion carries meaning (a panel arriving from the side), replace it with a short crossfade rather than nothing. Autoplaying or looping motion gets a pause control.

## Libraries

CSS transitions and `@keyframes` cover most UI. For sequences, layout animation or gestures, use the libraries in `~/.claude/reference/libraries.md` (Animation section; Motion is preferred over `framer-motion` for new work).

## Check

- Smooth at 60 fps on the target viewport; no jank in the `ui-checker-agent` run.
- Feels responsive: nothing makes the user wait.
- Reduced motion on: everything still works and nothing jumps.
- Each animation can be explained in one sentence of purpose.
- Slow-motion check before sign-off: play the motion at 2 to 5 times its duration, or step through it frame by frame, and look for jumps, wrong origins and overlapping objects.
