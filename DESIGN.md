---
name: RubikChain
description: Swiss editorial design for experimental infrastructure.
colors:
  paper: "#f5f4f0"
  ink: "#111111"
  signal: "#e13b35"
  muted: "#60605b"
  rule: "#cecdc6"
  hover-ink: "#a52b26"
  signal-side: "#b72c28"
  signal-top: "#ef6156"
  model-side: "#bdbcb6"
  model-front: "#deddd7"
  construction: "#b9b8b0"
typography:
  display:
    fontFamily: "Space Grotesk, sans-serif"
    fontSize: "clamp(64px, 6.9vw, 96px)"
    fontWeight: 500
    lineHeight: 0.99
    letterSpacing: "-0.04em"
  introduction:
    fontFamily: "Space Grotesk, sans-serif"
    fontSize: "18px"
    lineHeight: 1.6
    letterSpacing: "-0.015em"
  description:
    fontFamily: "Space Grotesk, sans-serif"
    fontSize: "14px"
    lineHeight: 1.65
  status:
    fontFamily: "Space Grotesk, sans-serif"
    fontSize: "12px"
    lineHeight: 1.6
  notation:
    fontFamily: "IBM Plex Mono, monospace"
    fontSize: "10px"
    lineHeight: 1.5
    letterSpacing: "0.04em"
spacing:
  "8": "8px"
  "16": "16px"
  "24": "24px"
  "28": "28px"
  "32": "32px"
  "40": "40px"
  "64": "64px"
components:
  button-primary:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
    padding: "17px 20px"
  button-primary-hover:
    backgroundColor: "{colors.signal-side}"
  button-secondary:
    textColor: "{colors.ink}"
    padding: "14px 0"
  button-rotate:
    backgroundColor: "{colors.paper}"
    padding: "10px 0 10px 12px"
  button-layer:
    textColor: "{colors.muted}"
    padding: "16px 3px"
  button-layer-selected:
    textColor: "{colors.ink}"
---

# Design System: RubikChain

## Overview

**Creative North Star: "State Assembly"**

Swiss editorial design meets experimental infrastructure: warm paper, precise type, fine rules, and a geometric object with a signal-red plane. The character is intelligent, precise, engineered, and original. Space and typography establish hierarchy; technical notation supports the explanation.

This captures the implemented landing-page hero, navigation, explanatory model, implementation strip, and footer. It serves enthusiasts, potential contributors, recruiters, educators, and developers through accessible language followed by direct technical evidence. It is not a design inventory for unimplemented application screens. The code-led implementation uses Next.js, TypeScript, and Tailwind; the model is server-rendered SVG enhanced with user-triggered controls. No raster imagery ships in this scope.

**Key Characteristics:**

- Warm paper, charcoal type, and one signal-red emphasis.
- Large editorial statements with restrained mono notation.
- Square controls, fine rules, and open geometric structure.
- Explicit interaction with a readable static fallback.

## Colors

The palette combines quiet neutral surfaces with a decisive red accent; the frontmatter records the implemented values.

### Primary

- **Signal Red** (`signal`): heading emphasis, selected layer markers, focus outlines, and the model's highlighted plane.
- **Signal Side / Signal Top** (`signal-side`, `signal-top`): directional shading of selected geometry; the side tone also fills the primary action on hover.
- **Deep Red Hover** (`hover-ink`): hover text for navigation, secondary actions, rotation, layer controls, and footer links.

### Neutral

- **Warm Paper** (`paper`): page and rotation-control background; top faces of inactive geometry; primary-action text.
- **Deep Charcoal** (`ink`): main text, primary action, strong dividing rules, and geometry outlines.
- **Secondary Ink** (`muted`): descriptions, status, figure notes, notation, and inactive layer controls.
- **Fine Rule** (`rule`): restrained dividers between model controls and implementation facts.
- **Model Side / Model Front** (`model-side`, `model-front`): depth cues in inactive cube faces.
- **Construction Gray** (`construction`): axes and dotted construction circle.

**The Signal Rule.** Use red for emphasis, selection, focus, and geometric explanation; preserve paper and charcoal as the dominant reading surface.

## Typography

**Display and Body Font:** Space Grotesk with sans-serif fallback, loaded through `next/font`.

**Label/Mono Font:** IBM Plex Mono with monospace fallback; loaded weights are regular and medium (400–500).

The geometric sans gives editorial copy a technical character without making it read like code. Mono is reserved for diagram notation, stage numbers, fact labels, and the footer signature.

### Hierarchy

- **Display:** medium weight, tight leading and tracking; the normative desktop clamp is in frontmatter. Tablet uses `clamp(58px, 7.1vw, 78px)`, mobile uses `clamp(56px, 12.4vw, 88px)`, and the narrowest breakpoint uses (50px).
- **Introduction:** relaxed leading; reduces to (16px) at tablet and mobile sizes.
- **Model description:** the description role remains (14px), with the caption at medium weight and (1.6) leading.
- **Project status:** the status role remains (12px), including on mobile.
- **Notation:** small mono headings and labels; responsive model headings use (8px) at tablet and (9px) on mobile. Implementation labels use (9px), stage numbers (11px).
- **Navigation and actions:** (14px) desktop; navigation and hero actions reduce to (12px) on mobile. Brand text is (26px), then (22px) on mobile and (19px) below the narrowest breakpoint.

**The Notation Rule.** Use mono to annotate structure and data; use Space Grotesk for explanations and actions.

## Layout

The centered shell has a maximum width of (1600px), with desktop gutters of (56px), tablet gutters of (32px), and mobile gutters of (22px). Below (359px), gutters become (16px). The desktop header has a minimum height of (104px), reducing to (82px) on mobile.

The hero uses a two-column grid (`1fr 1.12fr`) with a (28px) gap, reducing to (12px) at the tablet breakpoint. It stacks at (760px), with the complete introduction before the geometry and a (40px) gap. Desktop hero padding is (64px 0 48px), expands above (1500px), and becomes (42px 0 32px) on mobile.

The rhythm uses repeated compact spacing steps recorded in frontmatter rather than uniformly padded cards. The layer explanation has a two-column desktop layout and a single-column tablet/mobile layout. Its minimum height is (120px) desktop and (180px) mobile to accommodate stage copy. The implementation strip uses an intro plus four facts on desktop; mobile places the intro above a two-column fact grid. Its hidden mobile line break has an explicit text space so the phrase remains readable.

## Elevation & Depth

There are no box shadows. Fine rules separate page regions; projected SVG faces, charcoal outlines, directional shading, and construction lines give the model its depth. Page surfaces stay flat. There is no decorative glow, autoplay, scroll reveal, or continual rotation. The primary action changes background over (180ms ease-out); model fills change over (240ms ease-out). Reduced motion removes transitions and animations.

## Shapes

The implemented interface uses square controls and unrounded page regions. Fine dividers are (1px). The selected layer marker is a filled square (6px); the status marker is a square (5px). Geometry is built from projected polygons with a (1.2px) outline and round SVG stroke joins; the construction circle is a diagram element, not a rounded container convention.

## Components

### Actions

The primary protocol action is a charcoal rectangle with paper text and an inline diagonal arrow. The secondary source action is an unfilled text link with the same arrow language. Both use compact spacing and clear text labels; hover colors are recorded in frontmatter. The global visible-focus outline is signal red (2px) with a (5px) offset. Header links, rotation, and footer links explicitly provide minimum target height (44px); hero actions and layer controls obtain their target size from padding and text.

### Navigation

A geometric SVG mark, wordmark, and red period anchor the rule-separated header. Protocol, Architecture, and GitHub are direct links. On mobile, the Architecture header link is hidden; its footer link remains available. The skip link appears on keyboard focus.

### State Assembly model

The signature model is an explanatory SVG with a (600 × 500) viewBox and fluid width. Its accessible title and description identify the abstract structure and selected layer; the visible note explicitly says it is not live data. Rotation advances orientation by (90 degrees) per activation without autoplay. Three pressed-state buttons select Transactions, Execution, or Commitment, changing the highlighted plane and explanatory copy. A red square and darker text indicate selection; a polite live region announces updated copy.

The initial geometry and first explanation render on the server. Without JavaScript, inactive controls are hidden and a static-model note links the experience conceptually back to the protocol. The model is conceptual geometry, not real blocks, balances, or network telemetry.

### Implementation strip and footer

Definition-list facts use mono labels and sans values, separated from the hero by a strong top rule and a lighter bottom rule. The footer uses muted compact copy, a direct architecture link, and a mono signature. These are open editorial regions rather than cards. No inputs, chips, or card component system is implemented in this scope.

## Do's and Don'ts

### Do:

- **Do** keep paper and charcoal dominant, with red marking emphasis and state.
- **Do** preserve readable descriptions at 14px and project status at 12px across mobile layouts.
- **Do** maintain 44px interaction targets and the visible signal-red keyboard focus treatment.
- **Do** retain semantic text, static geometry, reduced-motion support, and explicit model labeling.
- **Do** use accessible explanation before specialized protocol notation.

### Don't:

- **Don't** introduce decorative glow, fake metrics, testimonials, or partner logos.
- **Don't** imply that the conceptual model displays a live network.
- **Don't** replace the square, rule-led editorial language with generic SaaS cards.
- **Don't** add continual rotation or autoplay to the explanatory model.
