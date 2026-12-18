# Accessibility

Workplane and the Enterprise Vibes Clubhouse studio are built so that everyone on a team can use them: by keyboard, with a screen reader, zoomed in, in Windows High Contrast, and with animations off.

## Conformance target

**WCAG 2.2 Level AA**, plus these Level AAA criteria:

| Criterion | What you get |
| --- | --- |
| 1.4.6 Contrast (Enhanced) | Body text is at least 7:1 in every theme, light and dark. The **High contrast** theme is 7:1 for all text, borders and the focus ring. |
| 2.5.5 Target Size (Enhanced) | Every button, link, tab, switch and field is at least 44 × 44 CSS px. Links inside a sentence are exempt, as the criterion allows. |
| 2.4.13 Focus Appearance | One thick focus ring (3 px, 4 px in High contrast) on everything you can reach by keyboard, with a gap so it shows on filled buttons. |
| 2.4.11 / 2.4.12 Focus Not Obscured | A focused control scrolls clear of the sticky header and of toasts at the bottom of the page. |
| 2.4.10 Section Headings | Every Home section and every panel section has a heading. |
| 2.4.9 Link Purpose (Link Only) | Link text says where it goes; links that open a new tab say so to screen readers. |
| 3.3.5 Help | Complex forms (Invite, Start a project, Connect) explain each field and suggest a fix when something is wrong. |
| 2.3.3 Animation from Interactions | Your system's "reduce motion" setting turns every animation and transition off. Workplane follows that setting only; there is no separate switch in the app. |
| 2.2.1 Timing Adjustable | Confirm buttons stay armed until you click again, press Escape or move away. Toasts leave after 6 seconds (8 with an action such as Undo or Retry); the timer pauses while you hover, focus or touch-hold the toast, and Escape or ✕ dismisses it. Errors are announced at once (`role="alert"`) but follow the same timing. **Profile → Accessibility → Keep notifications until dismissed** turns the timer off on that device for anyone who needs more time. An Undo you missed is still in Activity for Admins and owners. |
| 3.2.5 Change on Request | Nothing changes context unless you ask. Links that open a new tab are announced. |

The **live architecture** diagram is operable without a mouse: with the canvas focused, arrow keys pan, + and − zoom and 0 fits; Tab moves to the resources, which are named buttons (name, product, group, region, status), where arrow keys move between them, Enter or Space selects one and fills the details panel, and Escape clears. A visually hidden text description (every group, resource, status and dependency) sits beside the diagram, and **Download → Text description** saves it. Status is a word as well as a colour, every line style is in the legend, and the entry point is a 44 px icon button with an accessible name.

A project's **self-destruct timer** is a real deadline set by your team's policy, not an interface time limit. Its countdown is quiet for screen readers; a polite announcement is made once when it crosses the two-hour warning.

## How it is checked

Every pull request that touches either app runs, in headless Chromium:

- **axe-core** on Home, every drawer and every tab at 360, 768 and 1440 px, in light, dark and the High contrast theme (WCAG 2.2 A and AA rules; enhanced contrast is enforced in High contrast). Any serious or critical finding fails the build; the allow-list (`ci/e2e/axe-baseline.json`) is empty.
- **Target size**: any visible control under 44 × 44 px fails.
- **Focus**: tabbing through Home and each drawer checks a visible ring that nothing covers.
- **Keyboard flows** (`ci/e2e/keyboard.mjs`): each drawer opens with Enter, keeps focus inside, its main control works by keyboard, and Escape closes it and returns focus to the button that opened it. Also the view switcher, Ask, the Invite typeahead and Customize.
- **Reflow and text spacing**: no sideways scrolling at 320 px (400% zoom) or 640 px (200%), including with the WCAG text-spacing overrides.
- **Reduced motion**: no animation or transition longer than 10 ms.
- **Forced colors**: focus rings and panel edges stay visible; screenshots are kept for review.
- **Contrast unit tests** (`team-console-app/test/themes.test.js`): every theme meets AA for all pairs, 7:1 for body, status and chip text, and High contrast 7:1 for everything.

## Known exceptions

- **Brand accent and blue buttons in the default themes.** Links in the Carbon blue accent and the blue primary button in Carbon Gray 10 and Ocean are 4.5–6.4:1, which meets AA but not 7:1. Reaching 7:1 would mean a darker blue than the Carbon palette and the team's own accent colour. Choose the **High contrast** theme for 7:1 everywhere. The list lives in `ENHANCED_CONTRAST_EXCEPTIONS` (`team-console-app/public/themes.js`) and a test fails if it stops matching.
- **Custom colours.** An Admin's custom accent or header colour is checked for AA (4.5:1) when it is saved, not 7:1.
- **Third-party pages.** Links to IBM Cloud, GitHub and agent tools open pages we do not control.
- **Hosted sites in the Clubhouse.** The studio is covered; the pages you publish are yours. Saves flag a missing viewport and fixed-width layouts, and Carbon mode checks component use.

## Manual check before each release

Automated checks find about a third of problems. Before tagging a release, run through these with the release build:

1. **VoiceOver on macOS (Safari):** Home landmarks and headings (VO-U), Ask a question and hear the answer arrive, open Work with AI → Connect and pick a client, Manage team → Invite with the typeahead, close each drawer with Escape and land back on its button.
2. **VoiceOver on iOS (Safari):** swipe through Home; open Team and Work with AI from the header; make sure nothing is announced twice and every button says what it does.
3. **NVDA on Windows (Firefox or Chrome):** browse mode headings (H), forms mode in Invite and Customize, tabs with the arrow keys, a toast with Undo, the view switcher's description.
4. **Windows High Contrast** (or Chrome's forced-colors emulation): every control, ring and status has a visible edge.
5. **Zoom to 400%** in a desktop browser: Home and every drawer read in one column with no sideways scrolling.
6. **Keyboard only:** reach and use everything on Home and in every drawer; drag reorder works with Move up / Move down.

## Report a problem

Email **support@brendanfitzpatrick.club** with what you were doing, the page or panel, your browser, assistive technology and version, and what you expected. We aim to reply within two working days and treat blockers as bugs for the next release. You can also open an issue on GitHub.

Workplane shows this page from **About Workplane** (Profile) and the footer.
