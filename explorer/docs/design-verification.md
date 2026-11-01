# RubikScan design verification

Reviewed 2026-11-01 against the root [design system](../../DESIGN.md),
[product record](../../PRODUCT.md), and [direction contract](design-direction.md).
This is a scoped extension of RubikChain's “State Assembly” identity. Root design
and product files remain unchanged; this record does not replace their tokens.

## Verdict

The explorer preserves the established paper, charcoal, signal-red, square-control
and fine-rule language. Its denser inspection layout fits the existing identity
while making search, observed records and protocol limits the primary tools.
The desktop and mobile captures show the intended hierarchy without development
indicators. No replacement visual world or shipping raster assets were introduced.

## System comparison and extension patterns

| Area | Evidence and scoped extension |
| --- | --- |
| Palette | `globals.css` retains paper `#f5f4f0`, ink `#111111`, signal `#e13b35`, muted `#60605b` and rule `#cecdc6`. Explorer links reuse deep-red hover and primary actions reuse the signal-side hover. The demonstration disclosure adds a restrained warm tint (`#eee3d8`) and dark-red border (`#8e332b`); these are local notice treatments, not new global palette roles. |
| Typography | Space Grotesk remains the reading/action face; IBM Plex Mono annotates identifiers, values and observations. The inspection heading uses `clamp(38px, 4.7vw, 68px)` with tight tracking and 1.04 leading, then 46px on mobile. Tables use 11px mono, reducing to 10px on mobile; record values remain 14px and wrap. This is a denser data role rather than a change to the landing-page display scale. |
| Layout | The 1600px shell and 56px desktop gutters carry through. Explorer gutters become 32px at 1000px and 20px at 700px. The mobile breakpoint deliberately differs from the landing page's 760px/22px rules: navigation wraps, connection controls follow the title, metrics become two columns, and activity precedes protocol availability. |
| Rules and depth | Strong ink rules establish major regions; lighter rules divide fields, rows and observations. Page regions remain open and flat, without rounded cards or decorative shadows. The static charcoal chart extends the geometric vocabulary to measured block activity. |
| Controls | Full-width search uses a square outline, charcoal submit action and red focus-within ring. Pause/Resume, Refresh and pagination are restrained text controls. Global red visible focus remains available. Main navigation and text controls provide 44px minimum heights; compact identifier-copy controls are 30px wide by 32px high, a scoped density exception to the root 44px guidance. Copy feedback is announced through a status region. |
| Responsive records | Semantic tables keep every column inside a focusable horizontal scroll region, with a visible mobile scroll hint. Full record hashes wrap rather than widen the page. Detail definition lists and ambiguous search matches stack at 700px. |
| State and motion | Demonstration mode explicitly discloses synthetic fixtures on overview, detail and search results. Missing, offline, unsupported and loading results use textual notices. Polling is labelled, can be paused, and avoids background-tab interval reads. Tip changes warn that earlier observations may differ. Chart animation is disabled; reduced motion suppresses explorer animation and transitions. |

Search resolves ambiguous hashes into actual matches rather than assigning a type
from their shape. Exact amounts are presented as base-unit decimal values, with no
invented ticker or decimals. Recent transfers are labelled as a bounded sample;
timestamps, throughput and validator-set data are explicitly unavailable where the
protocol cannot provide them. These disclosures are part of the inspection pattern.

## Evidence and validation

Code inspected: `src/app/globals.css` and the explorer's `explorer.css`, `layout.tsx`,
`ui.tsx`, `activity.tsx`, `tables.tsx` and `view.tsx`. The captures below were visually
reviewed at desktop (1440px wide) and mobile (390px wide):

- [Desktop capture](screenshots/desktop.png)
- [Mobile capture](screenshots/mobile.png)

The captures are documentation evidence from the explicit demonstration adapter.
Their records and chart values are synthetic fixtures, not network statistics.
They are not shipped UI assets; the interface uses code, vector icons and chart
geometry, so there is no shipping raster provenance inventory.

Implementation validation reported by the build owner: 9/9 unit/integration checks,
TypeScript checking, and 5/5 browser checks passed. Browser coverage includes
desktop/mobile axe and page-overflow checks, search demonstration disclosure,
polling recovery from offline status, changed-tip notices and differing-observation
warnings. These results are reported evidence, not tests rerun by the documenter.
A final production build after dependency cleanup passed (exit 0), with all
explorer routes generated. Automated checks do not replace
manual assistive-technology evaluation or a live-node integration session.

## Pre-existing documentation drift

Root `PRODUCT.md` describes HTTP endpoints and a live explorer as planned. The
repository now contains the Rust HTTP API (`crates/node/src/api.rs` and
`crates/node/tests/http.rs`) and this explorer's node adapter. Treat that statement
as historical scope, not current implementation evidence. An implemented adapter
does not establish an available public network or approved performance benchmarks.
Root `DESIGN.md` also explicitly inventories the original landing-page scope; its
statement that no inputs or table system exists there does not describe this new
surface. Both root files were preserved as required by the extension boundary.
