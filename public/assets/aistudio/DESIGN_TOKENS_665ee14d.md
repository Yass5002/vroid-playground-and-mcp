# Google AI Studio — Complete Brand & Design System (`DESIGN_TOKENS.md`)

> **Target Product:** Google AI Studio (`https://aistudio.google.com`)  
> **Extraction Method:** Live rendered DOM inspection via Chrome DevTools Protocol (`getComputedStyle`, `CSS.getStyleSheetText`, `CSS.forcePseudoState`, `Emulation.setDeviceMetricsOverride`, `Emulation.setEmulatedMedia`) across Dark Mode and Light Mode (toggled via User Settings UI), plus static extraction of all **177 unique stylesheets (1,728,217 bytes of live CSS)**.  
> **Companion Modular Files:**  
> - [tokens.css](file:///home/yassine/aistudio-design-system/tokens.css) — Production-ready `:root` + `.dark-theme` + core `@keyframes` stylesheet  
> - [motion-and-loading.md](file:///home/yassine/aistudio-design-system/motion-and-loading.md) — All 165 `@keyframes`, 4 skeleton systems, 3 spinner systems, eclipse glow, generation shimmers, and `prefers-reduced-motion` rules  
> - [components.md](file:///home/yassine/aistudio-design-system/components.md) — Full component anatomy, variants, pseudo-states, and HTML/CSS recipes  
> - [responsive-and-layouts.md](file:///home/yassine/aistudio-design-system/responsive-and-layouts.md) — All 41 `@media` queries, 8-viewport measured matrix (`375px`–`1440px`), mobile drawer rules, and 6 page archetypes

---

## Inspected Pages, Overlays & Sources

### Live Routes Inspected
1. `https://aistudio.google.com/apps` — Build Home (hero composer, promo pill, suggestion chips, tabbed app grid, loading skeletons)
2. `https://aistudio.google.com/apps?source=user` — My Apps
3. `https://aistudio.google.com/apps?source=showcase` — Gallery Showcase
4. `https://aistudio.google.com/prompts/new_chat` — Playground Chat (3-pane shell, zero-state, bottom composer, Run settings right rail)
5. `https://aistudio.google.com/prompts/new_chat?model=gemini-nano-banana-3` — Images Playground
6. `https://aistudio.google.com/live` — Live Audio Playground (voice selector, multimodal controls)
7. `https://aistudio.google.com/library` — History / Library (segmented tabs, search pill, minimalist table)
8. `https://aistudio.google.com/projects` — Dashboard Projects (nested sidebar, project table, boot spinner)
9. `https://aistudio.google.com/api-keys` — Dashboard API Keys
10. `https://aistudio.google.com/usage` — Dashboard Usage (KPI stat cards, chart cards, filter controls)
11. `https://aistudio.google.com/docs` — Gemini API Documentation Portal (top nav, filterable sidebar, 2-col hero, always-dark tabbed code blocks, model cards)
12. `https://aistudio.google.com/apps/wrapped` — 2026 Passport / Wrapped (campaign editorial fonts & foil animations)
13. `https://aistudio.google.com/apps/596a38e4-60ee-43f4-8fa2-a79b0d00ba42?showPreview=true&showAssistant=true` — Build IDE Workspace (split-pane chat + preview + loading tips carousel)

### Overlays, Themes & Viewports Inspected
- **Overlays:** Settings menu popover, User Settings modal (`General | Playground | Build | Privacy`), What's New feed popover, Search Command Palette (`Ctrl /`), Account Switcher popover, Mobile Navigation Drawer (`375px`).
- **Themes:** Authentic `.dark-theme` (723 body CSS variables + 17 html variables) and authentic `.light-theme` (337 `light-dark()` variables + 80 explicit theme overrides).
- **Viewports:** `375×812` (mobile touch), `420×812`, `600×900`, `768×1024`, `960×900`, `1024×900`, `1200×900`, `1440×900`, plus native `1536×690`.
- **Stylesheet Corpus:** 177 unique stylesheets (`gstatic.com/_/mss/boq-makersuite/...`, Google Fonts CSS2 endpoints, and Angular component inline sheets).

---

## Merged Near-Duplicates Log

AI Studio carries three overlapping internal token generations (`--mat-sys-*`, `--color-v3-*`, `--v4-*`). Where tokens resolved to identical or perceptually indistinguishable values (`Δ ≤ 2` RGB units), they were consolidated in the semantic tables below while preserving the canonical live CSS variable names:

| Canonical Role | Merged Source Tokens & Values |
|---|---|
| Canvas Background (Light) | `--v4-bg-stage` (`#fcfcfc`), `--color-v3-surface` (`#fcfcfc`), `--docs-card-bg` (`#fcfcfc`) vs `--mat-sys-surface` (`#ffffff`) → kept `#fcfcfc` as stage canvas and `#ffffff` as elevated container |
| Canvas Background (Dark) | `--v4-bg-stage` (`#191919`), `--v4-bg-sidebar` (`#191919`), `--color-v3-surface` (`#191919`), `--color-v3-surface-left-nav` (`#191919`) — identical `#191919`; noted `--mat-sys-surface` (`#141313`) separately as legacy Mat3 surface |
| Elevated Container (Dark) | `--v4-bg-elevated` (`#1f1f1f`), `--v4-bg-control` (`#1f1f1f`), `--color-v3-surface-container` (`#1f1f1f`), `--docs-code-block-background` (`#1f1f1f`) — identical `#1f1f1f` |
| Primary Text | `--v4-text-primary`, `--color-v3-text`, `--docs-text-primary`, `--v4-composer-text-primary` — identical (`#1c1c1c` light / `#d4d4d4` dark) |
| Secondary Text | `--v4-text-secondary`, `--color-v3-text-var`, `--docs-text-secondary`, `--docs-caption-color` — identical (`rgba(28,28,28,0.68)` light / `#8c8c8c` dark) |
| Subtle Border | `--v4-border-subtle`, `--color-v3-outline-var`, `--color-v3-surface-left-nav-border`, `--docs-card-border`, `--docs-table-row-border` — identical (`rgba(28,28,28,0.06)` light / `#262626` dark) |
| Strong Border | `--v4-border-strong`, `--color-v3-outline`, `--docs-card-hover-border` — identical (`rgba(28,28,28,0.17)` light / `#333333` dark) |
| Link & Focus Blue | `--v4-text-link`, `--color-v3-text-link`, `--color-v3-outline-accent`, `--v4-composer-focus-ring`, `--v4-composer-accent-400`, `--color-v3-mode-blue` — identical (`#0b6dd3` light / `#87a9ff` dark) |
| Neutral Gray Near-Duplicates (`Δ=1–2`) | `--mat-sys-outline-variant` (`#c4c7c7`/`#c6c6ca`, `#444748`/`#45474a`) and `--mat-sys-secondary-container` (`#e4e2e1`/`#e5e2e2`, `#474746`/`#474647`) vary by 1–2 RGB units between `.dark-theme` and `.light-theme` declarations; consolidated to their active-mode values. |

---

## 1. Brand Essence

- **Visual Personality:** Quiet, studio-grade monochrome developer instrument punctuated by luminous, restrained bursts of the 4-color Google/Gemini spectrum. It feels closer to a refined linear/precision IDE (`#191919` matte charcoal canvas, hairline `#262626` borders, `Inter` + `Inter Tight`) than consumer Google Material You.
- **Density:** Medium-compact workbench density. Navigation items are `32px` tall, top bars are `56px`, tables are clean single-line/two-line rows with `12px–14px` vertical padding, and Docs opens up generously (`64px` section rhythm, `24px` paragraph spacing).
- **What Makes It Immediately Recognizable:**
  1. **Achromatic monochrome-first UI:** Primary buttons (`#f1f3f5` on dark, `#1c1c1c` on light), toggles, and surfaces are strictly neutral charcoal/paper — color is reserved exclusively for **AI magic** (composer eclipse glow, jelly ribbon logo, 4-color generation text shimmer), **links/focus rings** (`#87a9ff` / `#0b6dd3`), and **semantic status**.
  2. **The Floating `24px`-Radius Prompt Composer** with inset top sheen and optional 4-color atmospheric eclipse halo hovering above it.
  3. **Always-dark code blocks** (`color-scheme: dark`) even inside Light Mode documentation.
  4. **Blur-to-sharp brand entrances** (`jelly-logo-enter` + word-by-word `hero-word-fade` with `blur(10px) → blur(0)`).
  5. **Soft hairline separation instead of heavy drop shadows** in dark mode (`--v4-shadow-card: 0 0 0 0 transparent` paired with `1px solid #262626`).

---

## 2. Color

### 2A. Primitive Palette (Raw Values)

| Token Name | Value | CSS Variable | Usage |
|---|---|---|---|
| `primitive-neutral-0` | `#000000` | `--primitive-neutral-0` | Deep shadow base & scrims |
| `primitive-neutral-8` | `#141313` | `--primitive-neutral-8` | Legacy Material 3 dark surface |
| `primitive-neutral-10` | `#191919` | `--primitive-neutral-10` | Primary dark stage & sidebar canvas |
| `primitive-neutral-12` | `#1c1c1c` | `--primitive-neutral-12` | Primary light-mode ink & light primary CTA fill |
| `primitive-neutral-13` | `#1f1f1f` | `--primitive-neutral-13` | Dark elevated cards, controls, code blocks |
| `primitive-neutral-15` | `#252525` | `--primitive-neutral-15` | Dark subtle container, skeleton base, row hover |
| `primitive-neutral-16` | `#262626` | `--primitive-neutral-16` | Dark hairline border & divider |
| `primitive-neutral-17` | `#282828` | `--primitive-neutral-17` | Dark composer surface, dialog surface, suggestion chips |
| `primitive-neutral-18` | `#2a2a2a` | `--primitive-neutral-18` | Dark active nav pill & highest container |
| `primitive-neutral-21` | `#323232` | `--primitive-neutral-21` | Dark hover fill & tonal button base |
| `primitive-neutral-22` | `#333333` | `--primitive-neutral-22` | Dark strong/active border |
| `primitive-neutral-23` | `#343434` | `--primitive-neutral-23` | Dark composer tertiary icon button & disabled send bg |
| `primitive-neutral-28` | `#424242` | `--primitive-neutral-28` | Dark button container hover |
| `primitive-neutral-37` | `#575757` | `--primitive-neutral-37` | Dark disabled text & tertiary icon |
| `primitive-neutral-45` | `#707070` | `--primitive-neutral-45` | Dark shimmer highlight peak |
| `primitive-neutral-55` | `#8c8c8c` | `--primitive-neutral-55` | Dark secondary text & metadata ink |
| `primitive-neutral-83` | `#d4d4d4` | `--primitive-neutral-83` | Dark primary text ink |
| `primitive-neutral-92` | `#eaeaea` | `--primitive-neutral-92` | Light subtle-strong & shimmer highlight |
| `primitive-neutral-95` | `#f2f2f2` | `--primitive-neutral-95` | Light control & subtle container |
| `primitive-neutral-96` | `#f5f5f5` | `--primitive-neutral-96` | Light sidebar & loading base |
| `primitive-neutral-99` | `#fcfcfc` | `--primitive-neutral-99` | Light stage canvas & dark hero display headline |
| `primitive-neutral-100` | `#ffffff` | `--primitive-neutral-100` | Light elevated cards, composer, dialogs |
| `primitive-blue-700` | `#0b6dd3` | `--primitive-blue-700` | Light interactive link, focus ring, mode blue |
| `primitive-blue-500` | `#1a73e8` | `--primitive-blue-500` | Brand CTA blue (Light) |
| `primitive-blue-480` | `#1d6ce0` | `--primitive-blue-480` | Brand CTA blue (Dark) |
| `primitive-blue-400` | `#4285f4` | `--primitive-blue-400` | OaaS spinner stroke & Google Blue spectrum |
| `primitive-blue-300` | `#87a9ff` | `--primitive-blue-300` | Dark interactive link, focus ring, banner link |
| `primitive-red-600` | `#ba1a1a` | `--primitive-red-600` | Light error foreground |
| `primitive-red-450` | `#de3730` | `--primitive-red-450` | Active audio recorder indicator |
| `primitive-red-200` | `#ffb4ab` | `--primitive-red-200` | Dark error foreground |
| `primitive-green-700` | `#006c35` | `--primitive-green-700` | Light success foreground |
| `primitive-green-300` | `#3ddb85` | `--primitive-green-300` | Dark mode-green accent |
| `primitive-green-200` | `#80da88` | `--primitive-green-200` | Dark success foreground |
| `primitive-amber-650` | `#8f4e06` | `--primitive-amber-650` | Light warning foreground |
| `primitive-amber-400` | `#fcbd00` | `--primitive-amber-400` | Dark warning foreground & Google Yellow accent |
| `primitive-purple-600` | `#7547d0` | `--primitive-purple-600` | Light mode-purple accent |
| `primitive-purple-300` | `#c597ff` | `--primitive-purple-300` | Dark mode-purple & AI badge accent |

### 2B. Semantic Color Tokens (Light Mode vs. Dark Mode)

| Semantic Token | Light Value | Dark Value | CSS Variable | Usage |
|---|---|---|---|---|
| `color-bg-stage` | `#fcfcfc` | `#191919` | `--v4-bg-stage` | Main page canvas background |
| `color-bg-sidebar` | `#f5f5f5` | `#191919` | `--v4-bg-sidebar` | Left navigation rail background |
| `color-bg-elevated` | `#ffffff` | `#1f1f1f` | `--v4-bg-elevated` | Cards, popovers, panels, menus |
| `color-bg-control` | `#f2f2f2` | `#1f1f1f` | `--v4-bg-control` | Select dropdowns, input wells |
| `color-bg-subtle` | `#f2f2f2` | `#252525` | `--v4-bg-subtle` | Table row hover, badge pill fill |
| `color-bg-hover` | `rgba(28,28,28,0.055)` | `#323232` | `--v4-bg-hover` | Interactive item hover state |
| `color-bg-active` | `rgba(28,28,28,0.08)` | `#2a2a2a` | `--v4-bg-active` | Selected nav item & active segmented tab |
| `color-bg-dialog` | `#ffffff` | `#282828` | `--color-v3-dialog-surface` | Modal & dialog container surface |
| `color-composer-bg` | `#ffffff` | `#282828` | `--v4-composer-bg-primary` | Floating prompt composer container |
| `color-text-primary` | `#1c1c1c` | `#d4d4d4` | `--v4-text-primary` | Primary body copy, headings, labels |
| `color-text-secondary` | `rgba(28,28,28,0.68)` | `#8c8c8c` | `--v4-text-secondary` | Muted metadata, captions, inactive nav |
| `color-text-disabled` | `rgba(28,28,28,0.56)` | `#575757` | `--v4-text-disabled` | Disabled labels & icons |
| `color-text-link` | `#0b6dd3` | `#87a9ff` | `--v4-text-link` | Hyperlinks, focus rings, active tool pills |
| `color-border-subtle` | `rgba(28,28,28,0.06)` | `#262626` | `--v4-border-subtle` | Hairline dividers, card borders, table rules |
| `color-border-strong` | `rgba(28,28,28,0.17)` | `#333333` | `--v4-border-strong` | Outlined buttons, hovered borders, inputs |
| `color-action-primary-bg` | `#1c1c1c` | `#f1f3f5` | `--v4-composer-send-bg` | Primary monochrome CTA & composer send |
| `color-action-primary-fg` | `#ffffff` | `#141416` | `--v4-composer-send-fg` | Text/icon on primary monochrome CTA |
| `color-action-cta-bg` | `#1a73e8` | `#1d6ce0` | `--v4-button-container-cta` | Brand Google Blue primary CTA (when used) |
| `color-action-tonal-bg` | `#ffffff` | `#323232` | `--color-v3-button-container` | Secondary tonal button container |
| `color-action-accent-bg` | `#dbeafe` | `#393f51` | `--color-v3-button-container-accent` | Active tool chip (`Grounding with Google Search`) |
| `color-status-error` | `#ba1a1a` | `#ffb4ab` | `--mat-sys-error` | Validation & error foreground |
| `color-status-error-bg` | `#ffdad6` | `#93000a` | `--mat-sys-error-container` | Error container fill |
| `color-status-success` | `#006c35` | `#80da88` | `--mat-sys-success` | Success indicator & status |
| `color-status-warning` | `#8f4e06` | `#fcbd00` | `--mat-sys-warning` | Warning indicator & status |
| `color-status-info-bg` | `#d0e4ff` | `#04409f` | `--mat-sys-info-container` | Informational banner/chip container |
| `color-loading-base` | `#f5f5f5` | `#252525` | `--color-loading-background` | Moving-gradient skeleton base |
| `color-loading-highlight` | `#eaeaea` | `#707070` | `--color-loading-background-contrast` | Moving-gradient skeleton shimmer peak |
| `color-skeleton-base` | `rgba(199,199,199,0.2)` | `rgba(199,199,199,0.1)` | `--color-skeleton-shimmer` | `ms-skeleton` card placeholder base |
| `color-skeleton-highlight` | `rgba(199,199,199,0.4)` | `rgba(199,199,199,0.2)` | `--color-skeleton-shimmer-highlight` | `ms-skeleton` shimmer peak |

### 2C. Gradients & Opacity
- **Composer Eclipse 4-Color Spectrum:** `linear-gradient(98deg, #3186ff 14%, #3186ff 36%, #ff4641 53%, #fc0 67%, #0ebc5f 80%, #3186ff 93%)` at `--v4-eclipse-opacity: 0.24` (light) / `0.36` (dark).
- **Composer Primary Blue Gradient:** `linear-gradient(180deg, #1680f3, #126fd4)` (light) / `linear-gradient(180deg, #2b7fff, #155dfc)` (dark) (`--v4-composer-gradient-primary`).
- **Composer Inset Top Sheen:** `--v4-composer-inset-border-top` (`rgba(255,255,255,0.09 → transparent)` dark / `rgba(28,28,28,0.07 → transparent)` light).
- **Conic Promo Halo Primitives:** `--conic-blue-color: rgba(66,133,244,0.55)`, `--conic-red-color: rgba(219,55,45,0.5)`, `--conic-yellow-color: rgba(252,189,0,0.5)`, `--conic-green-color: rgba(26,166,74,0.5)`.
- **State Layer Opacities:** Hover `0.055`–`0.08`, Active/Selected `0.10`–`0.14`, Disabled text `0.36`–`0.38`, Scrim overlay `0.30` (`--color-v3-overlay-background`).

### 2D. Dark Mode Mechanism
- Controlled by `.dark-theme` vs `.light-theme` on `<body>` setting `color-scheme: dark` vs `color-scheme: light` (`html` declares `color-scheme: light dark`).
- **337** CSS custom properties use native CSS `light-dark(lightValue, darkValue)`; **80** additional properties (shadows, Material 3 surface/text overrides, dialog weights) switch explicitly via `.dark-theme` / `.light-theme` blocks.
- **Intentional dark-locked exception:** Docs code blocks (`.code-tabs`, `[docs-mode]`) force `color-scheme: dark` even when Light Mode is active.

### 2E. WCAG 2.1 Contrast Ratios (Computed Programmatically on Exact Resolved Pairs)

| Text / Background Pair | Light Mode Pair & Ratio | Dark Mode Pair & Ratio | WCAG Status |
|---|---|---|---|
| Primary text on stage (`--v4-text-primary` / `--v4-bg-stage`) | `#1c1c1c` / `#fcfcfc` → **16.61:1** | `#d4d4d4` / `#191919` → **11.86:1** | AAA (both) |
| Secondary text on stage (`--v4-text-secondary` / `--v4-bg-stage`) | `rgba(28,28,28,0.68)` / `#fcfcfc` → **5.77:1** | `#8c8c8c` / `#191919` → **5.23:1** | AA (both) |
| Interactive link on stage (`--v4-text-link` / `--v4-bg-stage`) | `#0b6dd3` / `#fcfcfc` → **4.94:1** | `#87a9ff` / `#191919` → **7.66:1** | AA / AAA |
| Mat3 on-surface / surface | `#1c1b1b` / `#ffffff` → **17.19:1** | `#e5e2e1` / `#141313` → **14.39:1** | AAA (both) |
| Mat3 on-primary / primary | `#ffffff` / `#777779` → **4.47:1** | `#1b1c1c` / `#ababab` → **7.44:1** | **Fail AA normal (Light)** / AAA (Dark) |
| Error on error-container | `#93000a` / `#ffdad6` → **7.24:1** | `#ffdad6` / `#93000a` → **7.24:1** | AAA (both) |
| On-error / error | `#ffffff` / `#ba1a1a` → **6.46:1** | `#690005` / `#ffb4ab` → **7.72:1** | AA / AAA |
| On-success / success | `#ffffff` / `#006c35` → **6.57:1** | `#00381f` / `#80da88` → **7.76:1** | AA / AAA |
| On-warning / warning | `#ffffff` / `#8f4e06` → **6.44:1** | `#4d2600` / `#fcbd00` → **7.80:1** | AA / AAA |
| On-info-container / info-container | `#04409f` / `#d0e4ff` → **7.25:1** | `#d0e4ff` / `#04409f` → **7.25:1** | AAA (both) |
| Markdown Alert: Note | `#254597` / `#e4edff` → **7.51:1** | `#7f9fef` / `#262d3d` → **5.32:1** | AAA / AA |
| Markdown Alert: Tip | `#1e6531` / `#e5ffee` → **6.71:1** | `#3cd07f` / `#1a2f23` → **7.13:1** | AA / AAA |
| Markdown Alert: Important | `#68557f` / `#f8f2ff` → **5.99:1** | `#c093f7` / `#322c3b` → **5.62:1** | AA (both) |
| Markdown Alert: Warning | `#685708` / `#fffbed` → **6.86:1** | `#ecb104` / `#362f1a` → **6.88:1** | AA (both) |
| Markdown Alert: Caution | `#97232e` / `#ffedef` → **7.17:1** | `#f7818b` / `#402427` → **5.65:1** | AAA / AA |

---

## 3. Typography

### 3A. Font Families, Sources & Licenses

| Role | Family & Fallbacks | Source | Weights Loaded | License |
|---|---|---|---|---|
| **Core UI Body & Controls** | `"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif` | Google Fonts (`Inter:wght@400;500`) | `400`, `500` (`600`/`700` on campaign) | SIL Open Font License 1.1 (OFL) |
| **Display & Page Headings** | `"Inter Tight", "Inter", sans-serif` | Google Fonts (`Inter+Tight:wght@300;500;600`) | `300`, `500`, `600` | SIL Open Font License 1.1 (OFL) |
| **Build Hero Headline** | `"Google Sans Flex", "Google Sans", "Inter", sans-serif` | Google Fonts (`Google+Sans+Flex:opsz,wght@6..144,1..1000`) | Variable `1–1000` | Google proprietary / Google Fonts Terms *(license text NOT FOUND in page assets — verify Google Fonts terms before commercial redistribution)* |
| **Monospace / Code** | `"DM Mono", "Google Sans Mono", ui-monospace, SFMono-Regular, Menlo, monospace` | Google Fonts / gstatic (`DM Mono` rendered in Docs; `Google Sans Mono` in `@font-face`) | `400` | `DM Mono`: SIL OFL 1.1; `Google Sans Mono`: Google proprietary (`NOT FOUND` in page) |
| **Icons** | `"Google Symbols"` (fallback `"Material Symbols Outlined"`) | gstatic (`Google Symbols` weight 300) | `300` (variable optical axis) | Apache 2.0 (Material Symbols) / Google proprietary (Google Symbols) |
| **Campaign Only (`/apps/wrapped`)** | `Space Grotesk`, `Anton`, `Archivo`, `Fraunces`, `Permanent Marker`, `Space Mono` | Google Fonts | Mixed display | OFL — **do not use on core product pages** |

### 3B. Type Scale (Exact Measured Computed Styles)

| Semantic Style | Family | Size | Line Height | Weight | Letter Spacing | Responsive Behavior | Usage |
|---|---|---|---|---|---|---|---|
| `type-docs-h1` | `Inter Tight` | `40px` (`2.5rem`) | `48px` (`1.2`) | `600` | `-1px` (`-0.025em`) | Drops to **`32px`** below `768px` | Docs hero headline (`Welcome to Gemini API`) |
| `type-hero-build` | `Google Sans Flex` | `36px` (`2.25rem`) | `43.2px` (`1.2`) | `400` | `-0.72px` (`-0.02em`) | Scales proportionally on mobile | Build home hero (`Build your ideas with Gemini`) |
| `type-kpi-metric` | `Inter Tight` | `28px` (`1.75rem`) | `34px` (`1.21`) | `600` | `normal` (`tabular-nums`) | Static | Dashboard KPI counters (`0`, usage metrics) |
| `type-page-title` | `Inter Tight` | `24px` (`1.5rem`) | `32px` (`1.33`) | `600` | `normal` (`-0.36px` in Docs H2/H3) | Static | Page headers (`History`, `API Keys`, `Gemini API Usage`, Docs H2) |
| `type-toolbar-title` | `Inter` | `16px` (`1rem`) | `24px` (`1.5`) | `500` | `normal` | Static | Playground top bar (`Playground`) |
| `type-body-large` | `Inter` | `16px` (`1rem`) | `24px` (`1.5`) | `400` | `-0.009em` (`--v4-letter-spacing-prose`) | Static | Docs intro & long-form paragraphs |
| `type-body-md` | `Inter` | `14px` (`0.875rem`) | `20px`–`21px` | `400` | `-0.006em` (`--v4-letter-spacing-body`) | Static | Default UI body, table cells, form labels, nav items |
| `type-button-label` | `Inter` | `14px` (`0.875rem`) | `20px` (`1.43`) | `500` | `-0.003em` (`--v4-letter-spacing-sm`) | Static | Buttons, chips, tabs, table headers |
| `type-code-block` | `DM Mono` | `14px` (`0.875rem`) | `22px` (`1.57`) | `400` | `normal` | Horizontally scrolls on mobile | Docs & prompt code blocks |
| `type-table-header-sm` | `Inter` | `12.25px` | `17.5px` | `500` | `0.005em` (`--v4-letter-spacing-label`) | Static | Compact History/Dashboard table `<tr>` header |
| `type-caption` | `Inter` | `12px` (`0.75rem`) | `18px` (`1.5`) | `400` | `0.015em` (`--v4-letter-spacing-caption`) | Static | Inspector headings (`Run settings`), timestamps, helper text |
| `type-nav-eyebrow` | `Inter` | `12px` (`0.75rem`) | `18px` (`1.5`) | `400`–`500` | `0.4px` (`uppercase`) | Static | Sidebar section headers (`EXPLORE`, `BUILD`, `MANAGE`, `GET STARTED`) |

---

## 4. Spacing, Sizing, Grid, Containers & Breakpoints

- **Base Grid:** `4px` spacing increment (`4, 8, 10, 12, 14, 16, 20, 24, 28, 32, 36, 40, 48, 56, 64px`).
- **Shell Dimensions:**
  - `size-header-height | 56px | --v4-header-height | Top toolbar & Docs header height`
  - `size-nav-rail | 212px | --nav-rail-width | Expanded desktop sidebar width (188px inner items)`
  - `size-inspector-rail | 300px | --run-settings-width | Playground right Run settings panel`
  - `size-composer-max | 874px | (component max-width) | Build home centered composer width`
  - `size-stage-max | 1180px | (inferred from 4×274.6px + gaps + padding) | Build app grid & Docs container cap`
- **Docs Spacing Scale (exact live tokens):** `--docs-space-section-gap: 64px`, `--docs-space-subsection-gap: 40px`, `--docs-space-divider: 48px`, `--docs-space-figure-top: 36px`, `--docs-space-figure-bottom: 56px`, `--docs-space-block-top: 28px`, `--docs-space-block-bottom: 36px`, `--docs-space-paragraph-bottom: 24px`, `--docs-space-grid-gap: 16px`, `--docs-space-card-padding: 20px 22px`, `--docs-space-table-cell-padding: 12px 16px`.
- **Breakpoints (exact `@media` thresholds from source):** `420px` (compact phone), `599.98px`/`600px` (primary mobile cutover — 266 rules), `640px`, `720px`, `768px` (tablet & Docs H1 cutover), `799px`/`800px`, `960px` (Build 2→4 col & Usage 1→3 col cutover), `1000px`, `1024px` (Docs sidebar + full 3-pane desktop), `1200px` (wide stage cap). Full 8-viewport measured matrix in [responsive-and-layouts.md](file:///home/yassine/aistudio-design-system/responsive-and-layouts.md).

---

## 5. Shape & Depth

### 5A. Border Radii
| Semantic Token | Value | CSS Variable | Usage |
|---|---|---|---|
| `radius-xs` | `4px` | `--mat-sys-corner-extra-small` | `PRO` badge, `.skeleton` lines, checkboxes |
| `radius-sm` | `8px` | `--mat-sys-corner-small` | Nav items, dropdown menus, form selects, `.loading-shimmer` |
| `radius-control` | `10px` | `--v4-header-icon-radius` | Header icon buttons, account profile pill |
| `radius-md` | `12px` | `--mat-sys-corner-medium` | Cards (Docs, KPI, Inspector), popovers, code blocks, callouts (most frequent: 210×) |
| `radius-lg` | `16px` | `--mat-sys-corner-large` | Modals (`User Settings`), empty-state tiles, import loading card |
| `radius-card` | `20px` | `--radius-card` | Build app gallery cards & skeletons |
| `radius-composer` | `24px` | `--radius-composer` | Floating Prompt Composer v2, below-fold app shelf top corners (`24px 24px 0 0`) |
| `radius-xl` | `28px` | `--mat-sys-corner-extra-large` | Material 3 large sheets |
| `radius-pill` | `9999px` | `--mat-sys-corner-full` | Buttons, suggestion chips, segmented tabs, search pills, badges |
| `radius-circle` | `50%` | `--radius-circle` | Circular icon buttons (`+`, mic, send, carousel arrows, avatars) |

### 5B. Borders, Shadows & Blur
- **Borders:** Consistently `1px solid` (`0.8px` rendered at 1.25× DPR) using `--v4-border-subtle` (`rgba(28,28,28,0.06)` light / `#262626` dark) for resting dividers and `--v4-border-strong` (`rgba(28,28,28,0.17)` light / `#333333` dark) for active/outlined controls.
- **Shadows (Theme-Adaptive):** Dark mode suppresses card shadows (`--v4-shadow-card: 0 0 0 0 transparent`) and relies on tonal steps + hairline borders, reserving real elevation for floating layers (`--v3-shadow-popover`, `--v3-shadow-dialog`). Light mode uses whisper-soft hairline ring + ambient lift (`0 0 0 0.5px rgba(28,28,28,0.08), 0 2px 8px rgba(0,0,0,0.03)`).
- **Blur Scale (from source CSS):** `blur(2px)` (subtle glow), `blur(8px)` (`jelly-logo-enter` start), `blur(10px)` (`hero-word-fade` start, `composer-eclipse-crest`, `.carousel__arrow` `backdrop-filter: blur(10px)`), `blur(14px) saturate(140%)` (frosted glass pills), `blur(18px)` (`composer-eclipse-ambient`), `blur(80px)` (large ambient background bloom).

### 5C. Z-Index Stacking Layers (Exact Source Values)
`0` (base) → `2` (sticky navbar header, inline chips) → `4` (sidebar overlay) → `6` (playground panel drawer) → `9` (viewport blur overlay) → `10` (drag-and-drop overlay) → `20` (prompt composer v2, feedback overlay) → `21` (inline interaction modal) → `25` (mobile sample controls) → `40` (sticky view-more headers & editor hovers) → `100` (picker close / sync callout) → `1000` (Angular CDK dialogs, menus, backdrops) → `1003–1004` (Google Picker modal) → `1100` (menu overlay) → `1101` (What's New popover) → `2550` (quick-input command palette) → `9999` (cookie notification bar).

---

## 6. Motion, Loading & Skeletons

*(Full verbatim CSS, all 165 keyframes, 4 skeleton systems, 3 spinner systems, and 103 reduced-motion rules are documented in [motion-and-loading.md](file:///home/yassine/aistudio-design-system/motion-and-loading.md).)*

- **Signature Easings:** `--ease-v4-out: cubic-bezier(0.23, 1, 0.32, 1)` (926×), `--ease-v4-smooth: cubic-bezier(0.22, 1, 0.36, 1)` (553×), `--ease-m3-standard: cubic-bezier(0.4, 0, 0.2, 1)` (284×), `--ease-m3-emphasized: cubic-bezier(0.2, 0, 0, 1)` (202×).
- **Skeletons:** `ms-skeleton` (`1.5s ease-in-out infinite`, `--color-skeleton-shimmer` → `--color-skeleton-shimmer-highlight`) for app cards/filter bars; `.skeleton` / `.loading-shimmer` (`290deg` diagonal sweep `1.7s linear infinite`, `--color-loading-background` → `--color-loading-background-contrast`) for list items.
- **Spinners:** `.oaas-spinner` (`1.4s`, Google Blue `#4285F4` stroke), GM3 4-layer circular progress (`6s`), and compact `1turn` inline busy spinners.
- **AI Generation & Hero Choreography:** `jelly-logo-enter` (`0.65s` blur+spring), `hero-word-fade` (`0.5s` per-word blur reveal), `.composer-eclipse-glow` (`3.8s` breathing 4-color halo), `.generating-title` (`5s` 4-color Google spectrum text shimmer), `.waiting-for-message` (`4s` metallic sweep), and `.carousel-wrapper` loading tips carousel with horizontal edge fade mask.
- **Reduced Motion:** All blur entrances swap to opacity-only (`*-simple`), and skeletons, shimmers, and eclipse breathing pause (`animation: none`) under `@media (prefers-reduced-motion: reduce)`.

---

## 7. Iconography, Imagery, Illustration & Logo Usage

- **Icon System:** **`Google Symbols`** variable icon font at `font-weight: 300` (light crisp 1px-feel outlined strokes; fallback `Material Symbols Outlined`), sized `18px` inside buttons/nav (`--ms-button-icon-size-override: 18px`), `20px` in standalone utility buttons, `14px` in carousel arrows/chevrons. Icons carry `notranslate` and `aria-hidden="true"` when decorative.
- **Brand Logo Lockup:**
  - Rendered via `<span class="ms-custom-icon">` with SVG background: `https://www.gstatic.com/aistudio/icons/ai_studio_lockup_dark.svg` (`aspect-ratio: 2132 / 259`, inside `152×32px` link `aria-label="Google AI Studio"`). Light-mode equivalent uses dark ink lockup (`ai_studio_lockup_light.svg` `(inferred from dark URL naming pattern)`).
  - Standalone animated **Jelly Ribbon Mark** (`56×56px`, 4-color Google Blue → Cyan → Green → Yellow → Red ribbon S-curve) is used centered above zero-state heroes on Build home and App loading carousels.
- **Imagery & Model Banners:**
  - Model cards use atmospheric horizon gradient `.webp` banners with distinct light/dark variants (e.g., `https://www.gstatic.com/aistudio/card-gradient/horizon/ion-eclipse_light.webp` and `*_dark.webp`).
  - App thumbnails render inside `border-radius: 12px`–`16px` frames with `1px solid var(--docs-media-outline)` and subtle `--docs-media-shadow`; Playground showcase tiles use `16:9` (featured) or `16:11` (live) aspect ratios.
  - User profile avatars sit inside a thin 4-color Google ring (`#4285f4`, `#ea4335`, `#fbbc05`, `#34a853`) for Pro/Google One accounts.

---

## 8. Components (Summary)

Complete anatomy, all interactive states, exact token bindings, and copy-pasteable HTML/CSS snippets are provided in [components.md](file:///home/yassine/aistudio-design-system/components.md), covering:
1. **Buttons** (Monochrome Primary Pill, Brand CTA Blue, Tonal Pill, Outlined Pill, Ghost/Icon Utility, Circular Composer Send, Disabled Run `Ctrl ↵`)
2. **Links** (Inline underlined prose links & muted utility arrow links)
3. **Floating Prompt Composer v2** (`24px` radius, inset top gradient, eclipse halo, attach `+`, active blue tool pill, mode dropdown, mic, circular send)
4. **Inputs, Selects, Slide Toggles & Segmented Pills**
5. **Cards** (App Gallery `20px`, Inspector/Model `12px`, KPI Metric `12px`, Docs Feature `12px`)
6. **Left Navigation Rail, Nested Sub-Nav, Docs Header & Bottom Utility Footer**
7. **Modals & Popovers** (User Settings `760×560`, Search Command Palette `600×413`, Settings Menu, What's New `360×400`, Account Switcher `295×294`)
8. **Data Tables** (Borderless horizontal hairline rows, two-line primary cell, hover highlight)
9. **Chips, Badges, Always-Dark Tabbed Code Blocks & 5-Tier Markdown Callouts**

---

## 9. Page Layout Patterns & Section Rhythm

*(Full specifications and responsive grids in [responsive-and-layouts.md](file:///home/yassine/aistudio-design-system/responsive-and-layouts.md).)*

1. **Build Home (`/apps`):** `212px` rail + centered hero (`Jelly Logo → 36px Headline → 874px Composer → Chips`) + elevated rounded shelf (`24px 24px 0 0`) holding 4-col (2-col `<960px`) app grid.
2. **3-Pane Playground (`/prompts/new_chat`, `/live`):** `212px` rail | fluid stage with `56px` toolbar + sticky bottom composer | `300px` right `Run settings` inspector (collapses to `tune` icon at `≤768px`).
3. **Centered Table (`/library`, `/projects`, `/api-keys`):** `212px` rail + `1040px`-max column (`32px 40px` padding), title + right actions over minimalist hairline table.
4. **Analytics Dashboard (`/usage`):** Nested rail + inline filter bar → 3-col KPI cards (`16px` gap) → `32px` break → `Overview` 2-col chart cards.
5. **Docs Portal (`/docs`):** `56px` top nav + `240px` filterable sidebar + `64px`/`40px`/`24px` editorial rhythm + 2-col hero with always-dark code block.
6. **Split-Pane IDE Workspace (`/apps/<id>`):** Full-bleed `56px` app bar (global nav hidden) + 34%/66% Assistant Chat / Live Preview split pane.

---

## 10. Voice & Microcopy

- **Tone:** Direct, calm, developer-respectful, action-first — zero marketing fluff or exclamation marks in core UI.
- **Capitalization:** Strictly **Sentence case** everywhere (`Build your ideas with Gemini`, `What do you want to build today?`, `Create a new project`, `Structured outputs`, `Grounding with Google Search`, `Enjoy these tips while you wait`), except:
  - Sidebar section eyebrows (`EXPLORE`, `BUILD`, `MANAGE`, `GET STARTED`, `MODELS`, `PROJECTS`, `USAGE & BILLING`) → `ALL CAPS`
  - Acronyms & proper nouns (`API`, `URL`, `PRO`, `UTC-8`, `Get Started`, `API Keys`, `My apps` / `Billing Support` — slight inconsistency noted in §13)
- **Button Label Style:** Short verb + noun (`Get API key`, `Copy Agent Prompt`, `Try in Playground`, `Create a new project`, `Import projects`, `Browse all`, `Surprise me`, `Run Ctrl ↵`). Keyboard shortcuts are inline hints (`Ctrl /`, `Ctrl ↵`).
- **Placeholders:** Conversational prompts (`What do you want to build today?`, `Start typing a prompt to see what our models can do`, `Make changes, add new features, ask for anything`, `Filter`, `Search`).
- **Empty & Waiting States:** Understated italic neutral labels (`No data available`), friendly loading guidance (`Loading your app` / `Enjoy these tips while you wait`).

---

## 11. Do & Don't Rules (To Keep New Pages Native)

- **DO** build on the matte charcoal/paper foundation (`#191919` dark / `#fcfcfc` light) with `1px solid` hairline dividers (`#262626` / `rgba(28,28,28,0.06)`).
- **DO** keep primary interactive controls monochrome (`#f1f3f5` on dark, `#1c1c1c` on light) and reserve the 4-color Google spectrum strictly for AI branding, generation shimmers, and the composer halo.
- **DO** pair `Inter Tight` (weight `600`, tight negative tracking) for `≥24px` headings with `Inter` (`400`/`500`) for all UI body/controls and `DM Mono` for code.
- **DO** keep code blocks dark (`color-scheme: dark`, `#1f1f1f`) in both Light and Dark themes.
- **DO** use `cubic-bezier(0.23, 1, 0.32, 1)` for UI transitions, match the exact skeleton recipe (`ms-skeleton` or `.loading-shimmer`), and provide `@media (prefers-reduced-motion: reduce)` fallbacks.
- **DO** gate hover-only effects inside `@media (hover: hover) and (pointer: fine)` and collapse the left rail to a drawer below `600px`–`960px`.
- **DON'T** use heavy blurred drop shadows on dark-mode cards (`--v4-shadow-card` is `transparent` in dark mode).
- **DON'T** tint neutral surfaces blue-gray (`#0f172a` Tailwind slate looks foreign next to AI Studio's pure achromatic `#191919` / `#1f1f1f` / `#282828` ramp).
- **DON'T** use `2026 Wrapped` campaign fonts (`Anton`, `Archivo`, `Fraunces`, `Permanent Marker`, `Space Grotesk`) on product UI pages.
- **DON'T** repeat live AI Studio's `#333` low-contrast focus rings — always apply `2px solid var(--v4-composer-focus-ring)` (`#87a9ff` dark / `#0b6dd3` light).

---

## 12. Ready-to-Paste `:root` + Dark Mode CSS Block

> Full extended stylesheet including all primitives, spacing, z-index, and `@keyframes` is also saved standalone at [tokens.css](file:///home/yassine/aistudio-design-system/tokens.css).

```css
:root {
  color-scheme: light;

  /* Typography */
  --font-family-ui: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  --font-family-display: "Inter Tight", "Inter", sans-serif;
  --font-family-hero: "Google Sans Flex", "Google Sans", "Inter", sans-serif;
  --font-family-mono: "DM Mono", "Google Sans Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
  --font-family-icons: "Google Symbols", "Material Symbols Outlined";
  --v4-letter-spacing-prose: -0.009em;
  --v4-letter-spacing-body: -0.006em;
  --v4-letter-spacing-sm: -0.003em;
  --v4-letter-spacing-label: 0.005em;
  --v4-letter-spacing-caption: 0.015em;

  /* Surfaces (Light) */
  --v4-bg-stage: #fcfcfc;
  --v4-bg-sidebar: #f5f5f5;
  --v4-bg-elevated: #ffffff;
  --v4-bg-control: #f2f2f2;
  --v4-bg-subtle: #f2f2f2;
  --v4-bg-subtle-strong: #eaeaea;
  --v4-bg-hover: rgba(28, 28, 28, 0.055);
  --v4-bg-active: rgba(28, 28, 28, 0.08);
  --color-v3-dialog-surface: #ffffff;
  --color-v3-dialog-border: rgba(28, 28, 28, 0.08);

  /* Text & Borders (Light) */
  --v4-text-primary: #1c1c1c;
  --v4-text-secondary: rgba(28, 28, 28, 0.68);
  --v4-text-disabled: rgba(28, 28, 28, 0.56);
  --v4-text-link: #0b6dd3;
  --v4-border-subtle: rgba(28, 28, 28, 0.06);
  --v4-border-card: rgba(28, 28, 28, 0.08);
  --v4-border-strong: rgba(28, 28, 28, 0.17);
  --v4-border-active: rgba(28, 28, 28, 0.31);

  /* Actions & Composer (Light) */
  --v4-button-container-cta: #1a73e8;
  --v4-button-container-cta-hover: #155ec2;
  --color-v3-button-container: #ffffff;
  --color-v3-button-container-high: #eaeaea;
  --color-v3-button-container-accent: #dbeafe;
  --v4-composer-bg-primary: #ffffff;
  --v4-composer-border-default: rgba(28, 28, 28, 0.08);
  --v4-composer-bg-tertiary: #ededed;
  --v4-composer-bg-tertiary-hover: #e3e3e3;
  --v4-composer-send-bg: #1c1c1c;
  --v4-composer-send-bg-hover: #2e2e2e;
  --v4-composer-send-bg-active: #111111;
  --v4-composer-send-fg: #ffffff;
  --v4-composer-send-disabled-bg: #f0f0f0;
  --v4-composer-send-disabled-fg: rgba(28, 28, 28, 0.36);
  --v4-composer-focus-ring: #0b6dd3;
  --v4-eclipse-opacity: 0.24;

  /* Status & Alerts (Light) */
  --mat-sys-error: #ba1a1a;
  --mat-sys-on-error: #ffffff;
  --mat-sys-error-container: #ffdad6;
  --mat-sys-on-error-container: #93000a;
  --mat-sys-success: #006c35;
  --mat-sys-on-success: #ffffff;
  --mat-sys-warning: #8f4e06;
  --mat-sys-on-warning: #ffffff;
  --mat-sys-info-container: #d0e4ff;
  --mat-sys-on-info-container: #04409f;

  /* Loading & Skeletons (Light) */
  --color-loading-background: #f5f5f5;
  --color-loading-background-contrast: #eaeaea;
  --color-skeleton-shimmer: rgba(199, 199, 199, 0.2);
  --color-skeleton-shimmer-highlight: rgba(199, 199, 199, 0.4);

  /* Radii, Layout, Elevation & Motion */
  --v4-header-height: 56px;
  --radius-xs: 4px;
  --radius-sm: 8px;
  --radius-control: 10px;
  --radius-md: 12px;
  --radius-lg: 16px;
  --radius-card: 20px;
  --radius-composer: 24px;
  --radius-pill: 9999px;
  --v4-shadow-card: 0 0 0 0.5px rgba(28, 28, 28, 0.08), 0 2px 8px rgba(0, 0, 0, 0.03);
  --v3-shadow-card-hover: 0 0 0 0.5px rgba(28, 28, 28, 0.12), 0 4px 12px rgba(0, 0, 0, 0.06);
  --v3-shadow-popover: 0 10px 24px -4px rgba(28, 28, 28, 0.1), 0 4px 8px -4px rgba(28, 28, 28, 0.06);
  --v3-shadow-dialog: 0 24px 48px -12px rgba(27, 27, 30, 0.18), 0 0 0 1px rgba(27, 27, 30, 0.04);
  --ease-v4-out: cubic-bezier(0.23, 1, 0.32, 1);
  --ease-v4-smooth: cubic-bezier(0.22, 1, 0.36, 1);
  --ease-m3-standard: cubic-bezier(0.4, 0, 0.2, 1);
  --ease-m3-emphasized: cubic-bezier(0.2, 0, 0, 1);
}

.dark-theme,
[data-theme="dark"] {
  color-scheme: dark;

  --v4-bg-stage: #191919;
  --v4-bg-sidebar: #191919;
  --v4-bg-elevated: #1f1f1f;
  --v4-bg-control: #1f1f1f;
  --v4-bg-subtle: #252525;
  --v4-bg-subtle-strong: #323232;
  --v4-bg-hover: #323232;
  --v4-bg-active: #2a2a2a;
  --color-v3-dialog-surface: #282828;
  --color-v3-dialog-border: rgba(255, 255, 255, 0.12);

  --v4-text-primary: #d4d4d4;
  --v4-text-secondary: #8c8c8c;
  --v4-text-disabled: #575757;
  --v4-text-link: #87a9ff;
  --v4-border-subtle: #262626;
  --v4-border-card: transparent;
  --v4-border-strong: #333333;
  --v4-border-active: #333333;

  --v4-button-container-cta: #1d6ce0;
  --v4-button-container-cta-hover: #175bc2;
  --color-v3-button-container: #323232;
  --color-v3-button-container-high: #424242;
  --color-v3-button-container-accent: #393f51;
  --v4-composer-bg-primary: #282828;
  --v4-composer-border-default: rgba(255, 255, 255, 0.1);
  --v4-composer-bg-tertiary: #343434;
  --v4-composer-bg-tertiary-hover: #424242;
  --v4-composer-send-bg: #f1f3f5;
  --v4-composer-send-bg-hover: #ffffff;
  --v4-composer-send-bg-active: #dfe3e8;
  --v4-composer-send-fg: #141416;
  --v4-composer-send-disabled-bg: #343434;
  --v4-composer-send-disabled-fg: rgba(255, 255, 255, 0.38);
  --v4-composer-focus-ring: #87a9ff;
  --v4-eclipse-opacity: 0.36;

  --mat-sys-error: #ffb4ab;
  --mat-sys-on-error: #690005;
  --mat-sys-error-container: #93000a;
  --mat-sys-on-error-container: #ffdad6;
  --mat-sys-success: #80da88;
  --mat-sys-on-success: #00381f;
  --mat-sys-warning: #fcbd00;
  --mat-sys-on-warning: #4d2600;
  --mat-sys-info-container: #04409f;
  --mat-sys-on-info-container: #d0e4ff;

  --color-loading-background: #252525;
  --color-loading-background-contrast: #707070;
  --color-skeleton-shimmer: rgba(199, 199, 199, 0.1);
  --color-skeleton-shimmer-highlight: rgba(199, 199, 199, 0.2);

  --v4-shadow-card: 0 0 0 0 transparent;
  --v3-shadow-card-hover: 0px 3px 6px 0px rgba(252, 252, 252, 0), 0px 0px 1px 0px rgba(252, 252, 252, 0.4);
  --v3-shadow-popover: 0 8px 24px rgba(0, 0, 0, 0.18);
  --v3-shadow-dialog: 0 24px 64px rgba(0, 0, 0, 0.6), 0 0 0 1px rgba(255, 255, 255, 0.05);
}
```

---

## 13. Gaps, Inconsistencies & Accessibility Issues (Verified Live)

1. **Playground `375px` Mobile Drawer Overlap (Bug — Verified Visually):** At `375×812`, when the `Run settings` panel is open on `/prompts/new_chat`, it overlaps the bottom floating prompt composer (`Media resolution / Default` collides directly with `Run Ctrl ↵`) and clips the top-right `Run settings` icons (`<>`, `✕`) off the right edge.
2. **Light Mode Switching Leakage on `/apps` (Bug — Verified Visually):** Selecting **Light** in User Settings while the OS/browser prefers dark leaves `html` at `color-scheme: light dark`, causing Build suggestion chips (`Build an Android app`), active nav pill (`+ New app`), and the account profile pill to remain dark-filled (`#282828` / `#2a2a2a`) on the `#fcfcfc` light canvas.
3. **Low-Contrast Focus Rings on Navigation & Run Controls (WCAG 2.4.11/2.4.13 Failure):** While icon buttons, slide toggles, and the composer send button use `#87a9ff` (`2px` solid / double halo), left-rail nav links, the profile pill, and the Run button render `outline: 1.6px solid #333333` on `#191919` (**1.37:1 contrast**), and the Model Selector card falls back to browser default `outline: 1px auto`.
4. **Missing `<h1>` Landmarks on Core Views (WCAG 1.3.1 / Heading Hierarchy):** `/apps` (`h2.hero-text`), `/library` (`h2` `"History"`), `/api-keys` (`h2`), `/projects`, and `/usage` (`h2` `"Gemini API Usage"`) render **zero `<h1>` elements**. Meanwhile `/prompts/new_chat` uses a `16px` `<h1>` (`"Playground"`), and `/docs` properly uses a `40px`/`32px` `<h1>`.
5. **Material 3 Light-Mode Primary Contrast Borderline Fail:** `--mat-sys-on-primary` (`#ffffff`) on `--mat-sys-primary` (`#777779`) computes to **4.47:1**, marginally below WCAG AA's `4.5:1` threshold for normal text.
6. **Three Overlapping Token Systems & 4 Skeleton Implementations:** Stylesheets mix `--mat-sys-*`, `--color-v3-*`, and `--v4-*` tokens (with minor 1–2 RGB drift on neutral variants) alongside 4 separate skeleton mechanisms (`ms-skeleton`, `.skeleton`, `.loading-shimmer`, `.preview-card--skeleton`) and 3 spinner implementations.
7. **Microcopy Capitalization Drift:** Mostly sentence case, but mixes Title Case on select items (`Get Started`, `API Keys`, `Billing Support`, `Paid services`) next to sentence case (`Get API key`, `My apps`, `Terms of service`, `Privacy policy`).
8. **Not Found / Outside Browser Scope:** Internal Google Figma token taxonomy names, commercial font licensing text for `Google Sans Flex` / `Google Sans Mono`, and un-triggered server error banner states (e.g., 429 quota exceeded toast) were not observable directly in the rendered browser session and are explicitly marked `NOT FOUND` where applicable.
