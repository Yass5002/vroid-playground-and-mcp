# Google AI Studio — Responsive Breakpoints, Mobile Behavior & Page Layouts

> Companion specification to [DESIGN_TOKENS.md](file:///home/yassine/aistudio-design-system/DESIGN_TOKENS.md).
> Includes **every `@media` breakpoint** found across AI Studio's 177 live stylesheets (`41` unique media queries) and **live measured DOM/grid/overflow audits** across **8 viewports (`375px`, `420px`, `600px`, `768px`, `960px`, `1024px`, `1200px`, `1440px`)** on 5 core page types.

---

## 1. Exact Breakpoint System (From Live `@media` Rules)

AI Studio combines **desktop-first `max-width` breakpoints** (Angular app shell & Build/Playground) with **mobile-first `min-width` breakpoints** (Docs & newer v4 containers):

| Tier | Exact `@media` Threshold | Rules in Source | Architectural Meaning |
|---|---|---:|---|
| **Compact Phone** | `max-width: 420px` | 4 | Tightens hero padding, compacts horizontal chip scrollers, adjusts carousel height (`450px`) |
| **Mobile (Primary Breakpoint)** | `max-width: 600px` / `max-width: 599.98px` | 266 | **Primary mobile cutover:** left nav rail becomes slide-over drawer (`Open navigation menu`), mobile top bar appears, suggestion chips horizontally scroll, composer buttons compact to icons (`Surprise me` collapses to sparkle icon!), History/Usage stack |
| **Small Tablet / Phablet** | `min-width: 640px` / `max-width: 720px` | 18 | Docs code tabs & card spacing adjustments, modal width transitions |
| **Tablet** | `max-width: 768px` / `min-width: 768px` / `799px`–`800px` | 62 | Docs H1 scales `32px → 40px` at `768px`; Playground right `Run settings` panel auto-collapses behind top-right `tune` button (`768px`); Docs hero stacks 1-col `< 768px` → 2-col `≥ 768px` |
| **Medium / Grid Expansion** | `max-width: 960px` / `max-width: 1000px` | 59 | **Grid cutover:** Build app cards jump **2 cols → 4 cols** at `960px`; Usage KPI cards jump **1 col → 3 cols** at `960px`; persistent left navigation rail expands (`212px`) |
| **Laptop / Desktop** | `min-width: 1024px` | 12 | Docs persistent left sidebar + right TOC appear; full 3-pane Playground workspace |
| **Wide Desktop** | `max-width: 1200px` | 20 | Build showcase container caps max-width (`~1150px` inner stage, `4 × 274.6px` cards at `1440px`), Usage chart cards expand |

### Interaction & Accessibility Media Queries Used in Production
- `@media (hover: hover) and (pointer: fine)` (**41×**) — Gates desktop-only hover lifts, tooltips, and arrow reveals so touch devices don't get sticky hover states.
- `@media (pointer: coarse)` (**26×**) & `@media (hover: none)` (**9×**) — Enlarges touch hit areas and keeps carousel controls statically visible (`opacity: 1`).
- `@media (forced-colors: active)` (**133×**) — Windows High Contrast mode border & focus ring fallbacks across Material/CDK controls.
- `@media (prefers-reduced-motion: reduce)` (**113×**) & `no-preference` (**78×**) — Disables blur entrances, shimmer loops, and eclipse breathing.

---

## 2. Live Measured Viewport Matrix (Verified at 8 Widths)

Every cell below was measured live via CDP `Emulation.setDeviceMetricsOverride` (`overflow: false` confirmed across all 40 page×viewport checks):

| Page | `375px` (Mobile) | `420px` | `600px` | `768px` (Tablet) | `960px` | `1024px` | `1200px` | `1440px` (Desktop) |
|---|---|---|---|---|---|---|---|---|
| **Build (`/apps`)** App Grid | 2 cols (`154.8px`) + mobile drawer toggle | 2 cols (`189.2px`) | 2 cols (`279.2px`) | 2 cols (`337.6px`) | **4 cols** (`210.8px`) | 4 cols (`226.6px`) | 4 cols (`270.6px`) | 4 cols (`274.6px`) |
| **Usage (`/usage`)** KPI Grid | 1 col (`343.2px`) | 1 col (`388px`) | 1 col (`568px`) | 1 col (`634.3px`) | **3 cols** (`255.7px`) | 3 cols (`274.7px`) | 3 cols (`327.5px`) | 3 cols (`399.5px`) |
| **Docs (`/docs`)** Hero H1 & Layout | `32px` H1, 1-col stacked hero + code block, key icon CTA | `32px` H1, 1-col | `32px` H1, 1-col | **`40px` H1**, 2-col hero + code block | `40px` H1, 2-col | `40px` H1 + left filter sidebar | `40px` H1, full shell | `40px` H1, full shell |
| **Playground (`/prompts/new_chat`)** | Mobile top bar (`≡ Playground`), Run Settings drawer *(NOTE: overlaps bottom composer if left open at `375px` — see Audit)* | Mobile top bar | Compact 1-pane | Collapsed left nav (`≡`) + collapsed right Run Settings (`tune` icon), 2-col zero-state showcase | 2-pane | 3-pane (Nav + Stage + Run Settings `300px`) | 3-pane | 3-pane |
| **History (`/library`)** | Single-column condensed table + stacked search/tabs | Single-column | Compact table | Centered container (`max-width: ~960px`) | Centered container | Left rail + centered table | Left rail + centered table | Left rail + centered table |

### Mobile-Specific Adaptations Observed at `375×812`
1. **Navigation Drawer (`vp_apps_375_drawer_open.png`):** Left `212px` rail hides off-canvas; a `36×36px` rounded-square hamburger button (`aria-label="Open navigation menu"`) sits top-left, opening the full nav rail as a modal overlay drawer (`z-index: 4`–`1000`).
2. **Composer Action Compression (`/apps` at `375px`):** `"Default mode ▾"` shortens to `"Default ▾"`; `"✦ Surprise me"` collapses from text+icon pill into a `32×32px` circular sparkle icon button!
3. **Suggestion Chips (`/apps` at `375px`):** Switch from centered wrap row to single-row horizontal scroll strip (`overflow-x: auto`) with right-edge scroll fade.
4. **Docs Header (`/docs` at `375px`):** Logo hides to make room for `≡` hamburger + centered `Docs | API reference | Learn` tabs + right `key` icon button (replacing `"Get API key"` label).
5. **App Card Skeletons on Mobile:** `.recent-apps-grid .app-card-skeleton` switches from fixed `289px` height to fluid `aspect-ratio: 3 / 4`, `padding: 4px`, `border-radius: 24px`.

---

## 3. Page Layout Patterns & Section Rhythm

AI Studio consists of **6 distinct layout archetypes** sharing one coherent token system:

### Archetype A: Build Studio Home (`/apps`, `/apps?source=user`, `/apps?source=showcase`)
- **Shell:** Persistent `212px` left rail + full-bleed dark `#191919` / light `#fcfcfc` stage.
- **Vertical Rhythm:**
  1. Top-right utility gear (`36×36px`, `16px` inset) + optional centered promo pill (`Try Gemini Helium`).
  2. Centered Hero block (`margin-top: 64px`–`96px`): `56×56px` Jelly Logo → `16px` gap → `36px Google Sans Flex` headline → `24px` gap → `874px`-max floating Composer v2 (`radius: 24px`) → `16px` gap → horizontal row of `39px` suggestion chips (`gap: 8px`).
  3. Below-the-fold elevated container (`max-width: 1180px`, `border-radius: 24px 24px 0 0`, `padding: 20px 24px`, `background: var(--v4-bg-elevated)`): Segmented tabs (`My apps | Shared with me | Gallery apps`) left + `Browse all →` link right → `16px` gap → `4-col` (`2-col` `<960px`) card grid (`gap: 16px`).

### Archetype B: 3-Pane AI Playground (`/prompts/new_chat`, Images, Video, Live Audio)
- **Shell:** `212px` left rail | fluid center stage (`min-width: 0; flex: 1`) | `300px` right **Run settings** inspector (`border-left: 1px solid var(--v4-border-subtle)`).
- **Center Stage:** `56px` top toolbar (`Playground` `16px 500` left; `Share`, `Compare`, `+`, `⋮` right) → scrollable zero-state / conversation transcript (max-width `~840px` centered) → sticky bottom floating composer (`padding: 0 24px 16px`).
- **Right Inspector (`Run settings`):** `56px` header (`Run settings` `12px`, `<> Get code`, close `✕`) → stacked `12px`-radius cards (Model selector, System instructions) → `16px` vertical gaps between labeled form controls (`Voice`, `Thinking level`) → collapsible `Tools` & `Advanced settings` accordions with `40px` toggle rows.

### Archetype C: Centered Data Table (`/library`, `/projects`, `/api-keys`)
- **Shell:** `212px` left rail (nested sub-nav under Dashboard) + centered content column (`max-width: 1040px`, `padding: 32px 40px` desktop / `16px` mobile).
- **Header Row:** `24px Inter Tight 600` page title left + action controls right (segmented filter pills + pill search input on History; `Understanding projects`, `+ Create a new project`, `Import projects` on Projects).
- **Content:** Full-width minimalist hairline data table (`24px` below header).

### Archetype D: Analytics Dashboard (`/usage`)
- **Shell:** Dashboard nested left rail + `padding: 32px 40px` stage.
- **Rhythm:** Title + status badge (`• Free tier`) → `20px` gap → inline filter bar (`Project`, `Time Range`, right-aligned `UTC-8`) → `20px` gap → **3-column KPI stat row** (`gap: 16px`) → `32px` gap → `Overview ⓘ` subheading → `16px` gap → **2-column chart card grid** (`min-height: 360px`, `gap: 16px`).

### Archetype E: Documentation Portal (`/docs`)
- **Shell:** Full-width `56px` top bar + `240px` searchable left sidebar (`Filter /`) + fluid reading stage (`max-width: 1120px`, `padding: 48px 56px`).
- **Explicit Vertical Rhythm (from `--docs-space-*` tokens):**
  - Major section gap: **`64px`** (`--docs-space-section-gap`)
  - Subsection gap: **`40px`** (`--docs-space-subsection-gap`)
  - Divider margin: **`48px`** (`--docs-space-divider`)
  - Figure margins: **`36px` top / `56px` bottom**
  - Code/callout block margins: **`28px` top / `36px` bottom**
  - Paragraph bottom: **`24px`** (`--docs-space-paragraph-bottom`)
  - Card grid gap: **`16px`**, card padding: **`20px 22px`**, card inner content gap: **`10px`**

### Archetype F: Split-Pane App IDE Workspace (`/apps/<id>`)
- **Shell:** Full-viewport `56px` top app bar (`← Back to start` pill left, app title centered, `Remix`, `Share`, `Publish`, gear right) — **left global nav rail is hidden** to maximize workspace!
- **Split Body:** Left Gemini assistant chat pane (`~34%` width, `border-right: 1px solid var(--v4-border-subtle)`, bottom composer) | Right Preview / Code / Device toolbar + live app iframe or loading tips carousel (`~66%` width).
