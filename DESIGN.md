# Design System Specification: The Culinary Editorial

 

## 1. Overview & Creative North Star

This design system moves away from the "boxy" nature of traditional SaaS to embrace a philosophy we call **"The Digital Maître D’."** Just as a high-end restaurant experience is defined by seamless service and an uncluttered table, this system prioritizes flow, sophisticated tonal depth, and editorial-grade typography.

 

The "Creative North Star" is **Quiet Authority.** We reject the "dashboard-of-widgets" look in favor of integrated, immersive layouts. We achieve this through "Integrated Architecture"-where the UI feels like a single, cohesive piece of fine stationery rather than a collection of floating cards. We lean into intentional white space as a functional tool to reduce cognitive load for busy restaurant managers.

 

---

 

## 2. Colors & Tonal Depth

The palette is rooted in a "Forest & Slate" signature. It is designed to feel permanent and professional, utilizing deep greens (`#14422b`) and muted slates (`#515f74`) to provide a calm backdrop for high-intensity restaurant operations.

 

### The "No-Line" Rule

**Explicit Instruction:** Do not use 1px solid borders to define sections. Layout boundaries must be established through background shifts. 

*   *Example:* A navigation sidebar using `inverse_surface` (Deep Charcoal) should sit directly against a `surface` (`#f7f9fb`) workspace. 

*   *Separation:* Use `surface_container_low` to define a sub-section on a `surface` background. The transition of color is the boundary.

 

### Surface Hierarchy & Nesting

Treat the UI as a physical stack of materials. 

*   **Base Layer:** `surface` (`#f7f9fb`) - The foundation of the application.

*   **Secondary Layer:** `surface_container_low` - Used for secondary grouping or side panels.

*   **Priority Layer:** `surface_container_lowest` (`#ffffff`) - Reserved for the primary interactive work surface (e.g., the booking grid or guest profile).

 

### The "Glass & Gradient" Rule

To inject "soul" into the SaaS, use Glassmorphism for transient elements like popovers or floating action bars. Use `surface_container_highest` with a 70% opacity and a `24px` backdrop blur. 

*   **Signature Texture:** For primary CTAs or high-level analytics, apply a subtle linear gradient: `primary` (`#14422b`) to `primary_container` (`#2d5a41`) at a 135-degree angle.

 

---

 

## 3. Typography

We utilize a dual-font strategy to balance character with utility. 

 

*   **Display & Headlines (Manrope):** Chosen for its geometric precision and modern "editorial" feel. High-contrast sizing (e.g., `display-lg` at 3.5rem) should be used for empty states or welcome screens to create a sense of premium space.

*   **Body & UI (Inter):** The workhorse. Inter provides maximum legibility for dense reservation lists and inventory tables.

 

**Hierarchy as Identity:**

*   **Title-lg (Inter, Medium):** Used for section headers.

*   **Field labels (Inter, Medium, 14px, sentence case):** The label above an input, a select or a group of choices. Never upper-cased, no letter-spacing.

*   **Label-sm (Inter, Semibold, 12px, sentence case):** Small metadata, table column headers and the term of a detail list. No caps and no tracking here either: capitals are kept for abbreviations such as "PLZ" or "URL".

 

---

 

## 4. Elevation & Depth

We eschew traditional shadows in favor of **Tonal Layering.**

 

### The Layering Principle

Avoid the "floating card" look. Instead, create depth by nesting:

1.  **Level 0:** `surface_dim` (The background "tabletop").

2.  **Level 1:** `surface_container` (The "tray").

3.  **Level 2:** `surface_container_lowest` (The "paper" where the data lives).

 

### Ambient Shadows

If a floating element (like a Modal or Menu) is required, use a tinted ambient shadow:

*   **Shadow:** `0px 12px 32px rgba(25, 28, 30, 0.06)` (Using a 6% opacity of the `on_surface` color). This mimics natural light falling on paper.

 

### The "Ghost Border" Fallback

Where separation is functionally required but a color shift is too subtle, use a **Ghost Border**:

*   **Token:** `outline_variant` at **15% opacity**. This provides a hint of structure without interrupting the visual flow.

 

---

 

## 5. Components

 

### Buttons

*   **Primary:** Gradient of `primary` to `primary_container`. `md` (0.375rem) roundedness. No border.

*   **Secondary:** `surface_container_high` background with `on_surface` text.

*   **Tertiary:** Ghost style. No background, `primary` text.

*   **Touch:** Where the main pointer is a finger (`pointer: coarse`), every button is at least 44px high with 16px text. With a mouse the sizes above stay.

 

### Inputs & Fields

*   **Style:** Minimalist. Only a bottom border using `outline` (0.5px) when inactive. Upon focus, transition to a `primary` 1.5px bottom border.

*   **Touch:** On a touch screen (`pointer: coarse`) inputs and selects are at least 44px high with 16px text; below 16px iOS zooms into the page when the field gets the focus. With a mouse they stay compact (14px text). 

*   **Error State:** Use `error` text and a `error_container` subtle background fill to highlight the entire field area.

 

### Cards & Lists

*   **Strict Rule:** No dividers. Separate list items using `16px` of vertical whitespace. 

*   **Interaction:** On hover, change the background of the list item to `surface_container_low`.

 

### Multi-Tenancy Branding

To support different restaurant brands while maintaining a premium SaaS feel, the `primary` and `surface_tint` tokens should be the only variables. The deep charcoal navigation (`inverse_surface`) remains constant to anchor the professional aesthetic.

 

### Bespoke Component: The "Status Ribbon"

Instead of a standard "Status Pill," use a vertical 4px accent line on the left side of a container using `tertiary` or `primary` colors to denote status (e.g., "Confirmed" vs. "Waitlist").

 

---

 

## 6. Do’s and Don’ts

 

### Do:

*   **Do** use extreme whitespace (32px+) between major functional blocks.

*   **Do** use `manrope` for numbers in analytics-it feels more "designed."

*   **Do** use `surface_bright` for areas meant to draw the eye during a fast-paced service shift.

 

### Don’t:

*   **Don’t** use pure black `#000000` for text; always use `on_surface` (`#191c1e`) for a softer, premium feel.

*   **Don’t** use "Card-in-Card" layouts. Use background tonal shifts to nest information.

*   **Don’t** use high-contrast shadows. If the shadow is the first thing you see, it is too heavy.

*   **Don't** use standard 1px borders for tables. Use row-striping with `surface_container_low` for readability.

---

## 7. Marketing Site

Applies to the public marketing pages (home page, nav, footer). Where it conflicts with the sections above, this section wins for those pages. The admin UI is unchanged.

### Layout

*   **One content width.** Every section uses `marketing-gutter` (1200px content, defined in `app/globals.css`). No section gets its own max-width.

*   **Three columns, 2rem gap.** A section is either 1/3 + 2/3 or three thirds, so all content starts on one of three vertical lines. Headings and the logo sit on the first line, body copy next to a heading on the second, the call to action on the third.

*   **Images may leave the grid, text may not.** Photos and screenshots can run out to the viewport edge with `bleed-left` / `bleed-right`.

*   **Separate sections with whitespace** or a full-width background change. No cards, borders or dividers around marketing content.

### Content

*   **Show the real product.** Use photos and real screenshots (the demo restaurant, the real subdomain, the real embed snippet). Never draw a fake UI.

*   **One primary action per page:** the 14-day trial.

### Type and controls

*   **Manrope** for headings and body copy. Headings are extra bold and sentence case.

*   **Buttons** are flat `primary` or white with a 6px radius. No gradients.

### Not used on marketing pages

*   Caps eyebrow labels above headings

*   Text pills and badges

*   Numbering as decoration (01, 02, 03)

*   Drawn UI mockups
