# Google AI Studio — Component Specifications & Code Recipes

> Companion specification to [DESIGN_TOKENS.md](file:///home/yassine/aistudio-design-system/DESIGN_TOKENS.md) and [tokens.css](file:///home/yassine/aistudio-design-system/tokens.css).
> All anatomy, sizes, tokens, and state deltas (`rest`, `:hover`, `:focus-visible`, `:active`, `:disabled`, `loading`, `error`) were measured directly via Chrome DevTools Protocol (`getComputedStyle` + `CSS.forcePseudoState`) on live AI Studio views.

---

## 1. Buttons

AI Studio uses **6 distinct button variants** across the core app, composer, and Docs portal.

### Anatomy & Variants

| Variant | Height | Radius | Padding | Typography | Fill (Light / Dark) | Text (Light / Dark) | Border |
|---|---|---|---|---|---|---|---|
| **Monochrome Primary Pill** (Docs CTA, Composer Send) | `36px`–`40px` (`32px` send circle) | `9999px` | `0 18px` | `14px/20px Inter 500` | `#1c1c1c` / `#f1f3f5` (hover `#2e2e2e` / `#fff`) | `#ffffff` / `#141416` | `none` |
| **Brand CTA Blue** (`--v4-button-container-cta`) | `36px` | `9999px` | `0 16px` | `14px/20px Inter 500` | `#1a73e8` / `#1d6ce0` (hover `#155ec2` / `#175bc2`) | `#ffffff` / `#ffffff` | `none` |
| **Tonal / Secondary Pill** (Run, Get API key, Share) | `32px`–`36px` | `9999px` (`8px`–`10px` toolbar) | `0 14px` | `14px/20px Inter 500` | `#f2f2f2` / `#323232` (hover `#eaeaea` / `#424242`) | `#1c1c1c` / `#d4d4d4` | `1px solid var(--v4-border-subtle)` |
| **Outlined Pill / Action** (Copy Agent Prompt, Learn more) | `36px` | `9999px` | `0 14px` | `14px/20px Inter 500` | `transparent` (hover `var(--v4-bg-hover)`) | `#1c1c1c` / `#d4d4d4` | `1px solid var(--v4-border-strong)` |
| **Ghost / Icon Utility** (Settings, Search, Key, Collapse) | `32px` (or `41×32px` rail) | `10px` (`50%` circle in composer) | `0` | Icon `18px`–`20px` | `transparent` (hover `var(--v4-bg-hover)`) | `var(--v4-text-secondary)` | `none` |
| **Composer Send (Circular)** | `32px × 32px` | `50%` | `0` | Icon `18px` | `var(--v4-composer-send-bg)` | `var(--v4-composer-send-fg)` | `none` |

### Verified States
- **Hover:** Tonal shifts up 1 surface step (`#323232 → #424242` dark, `rgba(28,28,28,0.055)` light); primary send shifts `#f1f3f5 → #ffffff` (dark) or `#1c1c1c → #2e2e2e` (light).
- **Focus-visible:**
  - Ideal pattern (Icon buttons, Switches, Send): `outline: 2px solid var(--v4-composer-focus-ring);` (`#0b6dd3` light / `#87a9ff` dark) OR double halo `box-shadow: 0 0 0 2px var(--v4-composer-bg-primary), 0 0 0 4px var(--v4-composer-focus-ring);`
  - *(Note: Live site has low-contrast `#333` outline on some nav/run buttons — always use `--v4-composer-focus-ring` in new pages.)*
- **Active:** `#111111` (light) / `#dfe3e8` (dark) on primary send; `var(--v4-composer-bg-secondary-active)` on secondary controls.
- **Disabled:**
  - Composer Send: `background: var(--v4-composer-send-disabled-bg)` (`#f0f0f0` / `#343434`), `color: var(--v4-composer-send-disabled-fg)` (`rgba(28,28,28,0.36)` / `rgba(255,255,255,0.38)`).
  - Playground Run button (empty prompt): `background: #1f1f1f; color: #575757; border: 1px solid #333333; cursor: not-allowed;`.
- **Loading:** Replace leading icon with `16px` inline SVG spinner (`animation: spin 1s linear infinite`) and set `aria-busy="true"`.

```html
<button class="ais-btn ais-btn--primary">Get Started</button>
<button class="ais-btn ais-btn--tonal">Get API key</button>
<button class="ais-btn ais-btn--outlined">Copy Agent Prompt</button>
<button class="ais-btn ais-btn--run" disabled>
  <span>Run</span>
  <kbd class="ais-kbd">Ctrl ↵</kbd>
</button>
```
```css
.ais-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  height: 36px;
  padding: 0 16px;
  border-radius: var(--radius-pill);
  font: 500 14px/20px var(--font-family-ui);
  letter-spacing: var(--v4-letter-spacing-sm);
  border: 1px solid transparent;
  cursor: pointer;
  transition: background-color 150ms var(--ease-v4-out), border-color 150ms var(--ease-v4-out), color 150ms var(--ease-v4-out);
}
.ais-btn:focus-visible {
  outline: 2px solid var(--v4-composer-focus-ring);
  outline-offset: 2px;
}
.ais-btn--primary {
  background: var(--v4-composer-send-bg);
  color: var(--v4-composer-send-fg);
}
.ais-btn--primary:hover:not(:disabled) { background: var(--v4-composer-send-bg-hover); }
.ais-btn--primary:active:not(:disabled) { background: var(--v4-composer-send-bg-active); }
.ais-btn--tonal {
  background: var(--color-v3-button-container);
  color: var(--v4-text-primary);
  border-color: var(--v4-border-subtle);
}
.ais-btn--tonal:hover:not(:disabled) { background: var(--color-v3-button-container-high); }
.ais-btn--outlined {
  background: transparent;
  color: var(--v4-text-primary);
  border-color: var(--v4-border-strong);
}
.ais-btn--outlined:hover:not(:disabled) { background: var(--v4-bg-hover); }
.ais-btn:disabled {
  background: var(--v4-composer-send-disabled-bg);
  color: var(--v4-composer-send-disabled-fg);
  border-color: var(--v4-border-subtle);
  cursor: not-allowed;
}
```

---

## 2. Links

- **Inline prose link:** `color: var(--v4-text-link)` (`#0b6dd3` light / `#87a9ff` dark), `text-decoration: underline` in Docs body copy (`Choosing a model`), `none` in nav/cards with color shift on hover.
- **Section utility link (`Browse all →`, `Interactions API >`):** `14px/20px Inter 500`, `color: var(--v4-text-secondary)`, shifts to `var(--v4-text-primary)` on hover with `4px` icon gap.

```css
.ais-link {
  color: var(--v4-text-link);
  text-decoration: underline;
  text-underline-offset: 3px;
}
.ais-link:focus-visible {
  outline: 2px solid var(--v4-composer-focus-ring);
  outline-offset: 2px;
  border-radius: 4px;
}
```

---

## 3. Floating Prompt Composer v2 (Signature Component)

Measured live on `/apps` (`874×130px` max desktop width, `border-radius: 24px`) and `/prompts/new_chat` (bottom-docked floating bar).

- **Anatomy:**
  1. Optional atmospheric **Eclipse Glow** (`top: -36px`, `z-index: 0`, 4-color blurred halo — see [motion-and-loading.md](file:///home/yassine/aistudio-design-system/motion-and-loading.md)).
  2. **Surface card:** `background: var(--v4-composer-bg-primary)` (`#ffffff` light / `#282828` dark), `border: 1px solid var(--v4-composer-border-default)`, `border-radius: 24px`, top highlight gradient (`--v4-composer-inset-border-top`).
  3. **Input row:** Borderless `<textarea>` (`14px`–`15px` Inter 400, `color: var(--v4-composer-text-primary)`, placeholder `var(--v4-text-secondary)`).
  4. **Action toolbar row:** Left cluster (`+` circular attach button `32×32px`, `Tools` button, active removable tool pill e.g. `G Grounding with Google Search ×`); Right cluster (`Default mode ▾`, `✦ Surprise me`, circular mic `32×32px`, circular `↑` Send or `Run Ctrl ↵` pill).

```html
<div class="ais-composer">
  <textarea class="ais-composer__input" rows="2" placeholder="What do you want to build today?"></textarea>
  <div class="ais-composer__footer">
    <div class="ais-composer__group">
      <button class="ais-circle-btn" aria-label="Add attachment">+</button>
    </div>
    <div class="ais-composer__group">
      <button class="ais-ghost-pill">Default mode ▾</button>
      <button class="ais-ghost-pill">✦ Surprise me</button>
      <button class="ais-circle-btn" aria-label="Voice input">mic</button>
      <button class="ais-send-btn" aria-label="Submit" disabled>↑</button>
    </div>
  </div>
</div>
```
```css
.ais-composer {
  position: relative;
  width: 100%;
  max-width: 874px;
  min-height: 120px;
  padding: 16px 16px 12px;
  border-radius: var(--radius-composer);
  background: var(--v4-composer-bg-primary);
  border: 1px solid var(--v4-composer-border-default);
  box-shadow: var(--v4-shadow-card);
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 12px;
}
.ais-composer:focus-within { border-color: var(--v4-border-strong); }
.ais-composer__input {
  width: 100%;
  border: 0;
  outline: 0;
  resize: none;
  background: transparent;
  color: var(--v4-composer-text-primary);
  font: 400 14px/22px var(--font-family-ui);
}
.ais-composer__input::placeholder { color: var(--v4-text-secondary); }
.ais-composer__footer { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.ais-composer__group { display: flex; align-items: center; gap: 8px; }
.ais-circle-btn {
  width: 32px; height: 32px; border-radius: 50%; border: 0;
  background: var(--v4-composer-bg-tertiary); color: var(--v4-composer-icon-primary);
  display: grid; place-items: center; cursor: pointer;
}
.ais-circle-btn:hover { background: var(--v4-composer-bg-tertiary-hover); }
.ais-send-btn {
  width: 32px; height: 32px; border-radius: 50%; border: 0;
  background: var(--v4-composer-send-bg); color: var(--v4-composer-send-fg);
  display: grid; place-items: center; cursor: pointer;
}
.ais-send-btn:disabled {
  background: var(--v4-composer-send-disabled-bg);
  color: var(--v4-composer-send-disabled-fg);
  cursor: not-allowed;
}
```

---

## 4. Inputs, Selects, Toggles & Sliders

| Control | Measured Geometry & Tokens | States |
|---|---|---|
| **Outlined Input / Search Pill** (History search, Docs Filter `/`) | `height: 36px` (`32px` sidebar filter), `border-radius: 9999px` (History) or `8px` (Settings/Docs), `border: 1px solid var(--v4-border-subtle)`, `padding: 0 12px`, `14px Inter` | Focus: `border-color: var(--v4-composer-focus-ring)`; Error: `border-color: var(--mat-sys-error)` + helper text `12px var(--mat-sys-error)`; Disabled: `opacity: 0.38` |
| **Select Dropdown** (`Thinking level: High`, `Project`, `Time Range`) | `height: 36px`–`40px`, `border-radius: 8px`–`10px`, `background: var(--v4-bg-control)`, `border: 1px solid var(--v4-border-subtle)`, trailing chevron `18px` | Open panel: `background: var(--v4-bg-elevated)`, `border-radius: 8px`, `box-shadow: var(--v3-shadow-dropdown)`, `_mat-select-enter` |
| **Slide Toggle Switch** (Run Settings Tools, Autocomplete) | Track `36×20px` pill, unselected track `rgba(255,255,255,0.2)` (dark) / `rgba(28,28,28,0.16)` (light), selected track `#ffffff` (dark) / `#1c1c1c` (light), handle `var(--mat-slide-toggle-selected-handle-color)` (`#191919` dark / `#fcfcfc` light) | Focus-visible: `outline: 2px solid var(--v4-composer-focus-ring); outline-offset: 2px;` |
| **Segmented Pill Radio / Tabs** (`All \| My files \| Shared`, `Ctrl + Enter \| Enter`) | Outer track `padding: 2px`, `border-radius: 9999px`, `background: var(--color-v3-surface-container)`, `border: 1px solid var(--v4-border-subtle)`. Active tab `height: 32px`, `padding: 0 12px`, `background: var(--v4-bg-active)`, `color: var(--v4-text-primary)`. | Hover on inactive: `color: var(--v4-text-primary)` |

```html
<label class="ais-field">
  <span class="ais-field__label">Thinking level</span>
  <select class="ais-select">
    <option>High</option>
    <option>Medium</option>
    <option>Minimal</option>
  </select>
</label>
```
```css
.ais-field { display: flex; flex-direction: column; gap: 6px; }
.ais-field__label { font: 400 13px/18px var(--font-family-ui); color: var(--v4-text-primary); }
.ais-select {
  height: 38px;
  padding: 0 12px;
  border-radius: var(--radius-sm);
  background: var(--v4-bg-control);
  color: var(--v4-text-primary);
  border: 1px solid var(--v4-border-subtle);
  font: 400 14px/20px var(--font-family-ui);
}
.ais-select:hover { border-color: var(--v4-border-strong); }
.ais-select:focus-visible { outline: 2px solid var(--v4-composer-focus-ring); outline-offset: 1px; }
.ais-select[aria-invalid="true"] { border-color: var(--mat-sys-error); }
```

---

## 5. Cards (4 Production Archetypes)

1. **App Gallery Card (`/apps`):** `273×287px` (desktop 4-col grid), `border-radius: 20px`, `background: var(--color-v3-surface-container)`, `border: 1px solid var(--v4-border-subtle)`, `padding: 8px`, preview thumbnail + footer title/metadata. Hover: `box-shadow: var(--v3-shadow-card-hover)`.
2. **Inspector / Model Selector Card (Playground right rail):** `border-radius: 12px`, `padding: 12px 14px`, `background: transparent` or `var(--v4-bg-elevated)`, `border: 1px solid var(--v4-border-subtle)`, title (`14px Inter 500`), monospace model ID (`12px var(--v4-text-secondary)`), 2–3 line description, right chevron `>`.
3. **KPI Metric & Chart Card (`/usage`):** `border-radius: 12px`, `padding: 16px 20px`, `background: var(--v4-bg-elevated)`, `border: 1px solid var(--v4-border-subtle)`. Label (`13px var(--v4-text-secondary)`), large tabular figure (`28px Inter Tight 600; font-variant-numeric: tabular-nums;`), empty-state italic muted caption (`No data available`).
4. **Docs Feature / Model Card (`/docs`):** `border-radius: var(--docs-card-radius)` (`12px`), `padding: var(--docs-space-card-padding)` (`20px 22px`), `background: var(--docs-card-bg)`, `border: 1px solid var(--docs-card-border)`, `box-shadow: var(--docs-card-shadow)`. Hover: `background: var(--docs-card-hover-bg); border-color: var(--docs-card-hover-border); box-shadow: var(--docs-card-hover-shadow);`.

```html
<article class="ais-card">
  <div class="ais-card__eyebrow">Total input tokens</div>
  <div class="ais-card__row">
    <span class="ais-card__metric">0</span>
    <span class="ais-card__empty">No data available</span>
  </div>
</article>
```
```css
.ais-card {
  background: var(--v4-bg-elevated);
  border: 1px solid var(--v4-border-subtle);
  border-radius: var(--radius-md);
  padding: 16px 20px;
  box-shadow: var(--v4-shadow-card);
  transition: border-color 150ms var(--ease-v4-out), box-shadow 150ms var(--ease-v4-out);
}
.ais-card--interactive:hover {
  border-color: var(--v4-border-strong);
  box-shadow: var(--v3-shadow-card-hover);
}
.ais-card__eyebrow { font: 400 13px/18px var(--font-family-ui); color: var(--v4-text-secondary); margin-bottom: 12px; }
.ais-card__row { display: flex; align-items: baseline; justify-content: space-between; }
.ais-card__metric { font: 600 28px/34px var(--font-family-display); color: var(--v4-text-primary); font-variant-numeric: tabular-nums; }
.ais-card__empty { font: italic 400 13px/18px var(--font-family-ui); color: var(--v4-text-secondary); }
```

---

## 6. Navigation Rail, Docs Header & Utility Footer

### Core Left Navigation Rail (`212px` expanded, `188px` inner items, collapses to overlay drawer `< 960px`)
- **Surface:** `background: var(--v4-bg-sidebar)` (`#f5f5f5` light / `#191919` dark), `border-right: 1px solid var(--color-v3-surface-left-nav-border)`.
- **Header (`56px`):** Brand lockup (`152×32px`) left + rail collapse toggle (`menu_open`) right.
- **Section Eyebrows (`EXPLORE`, `BUILD`, `MANAGE`):** `11px`–`12px Inter 500`, `text-transform: uppercase`, `letter-spacing: 0.4px`, `color: var(--v4-text-secondary)`.
- **Nav Item:** `height: 32px`, `border-radius: 8px`, `padding: 0 10px`, `gap: 10px`, `14px/20px Inter 400`.
  - Inactive: `color: var(--v4-text-secondary)`, `background: transparent`.
  - Hover: `background: var(--v4-bg-hover)`, `color: var(--v4-text-primary)`.
  - Active: `background: var(--v4-bg-active)` (`#2a2a2a` dark / `rgba(28,28,28,0.08)` light), `color: var(--v4-text-primary)`, `font-weight: 500`.
- **Nested Sub-Nav (Dashboard `/projects`, `/api-keys`, `/usage`):** Slides in with `< Dashboard` back link at top, grouping `PROJECTS`, `USAGE & BILLING`, `OBSERVABILITY`.
- **Bottom Utility Footer (replaces traditional website footer):**
  - 4-button icon row (`41×32px` each): What's new (`notifications`), Settings (`settings`), Search (`search`, `Ctrl /`), Get API key (`key`).
  - Account profile pill (`188×44px`, `border-radius: 10px`, `background: var(--v4-bg-elevated)`, `border: 1px solid var(--v4-border-subtle)`): Google 4-color ring avatar + truncated email + monochrome `PRO` badge (`11px`, `border-radius: 4px`, `background: var(--v4-bg-subtle-strong)`).

### Docs Top Header (`56px` height, `/docs`)
- Left: `Google AI Studio` lockup (hamburger menu left on `≤ 768px`).
- Center: Segmented top-level nav (`Docs` active pill, `API reference`, `Learn`).
- Right: `Get API key` tonal pill (`key` icon-only at `375px`).

---

## 7. Modals, Dialogs & Popovers

| Overlay Type | Measured Size | Surface & Border | Radius | Shadow | Backdrop |
|---|---|---|---|---|---|
| **User Settings Modal** (2-pane: sidebar tabs + settings pane) | `760×560px` | `var(--color-v3-dialog-surface)` (`#fff` / `#282828`), `1px solid var(--color-v3-dialog-border)` | `16px` | `var(--v3-shadow-dialog)` | Dark translucent scrim (`rgba(0,0,0,0.5)` / backdrop blur optional) |
| **Search Command Palette (`Ctrl /`)** | `600×413px` | `var(--color-v3-dialog-surface)`, `1px solid var(--color-v3-dialog-border)` | `12px` | `var(--v3-shadow-dialog)` | Scrim (`z-index: 1000`) |
| **Settings Context Menu** | `231–289px` wide | `var(--v4-bg-elevated)`, `1px solid var(--v4-border-subtle)` | `8px` | `var(--v3-shadow-dropdown)` | Transparent CDK backdrop |
| **What's New Feed Popover** | `360×400px` | `var(--v4-bg-elevated)`, `1px solid var(--v4-border-subtle)` | `12px` | `var(--v3-shadow-lg)` | `z-index: 1101` |
| **Account Switcher Popover** | `295×294px` | `var(--v4-bg-elevated)`, `1px solid var(--v4-border-subtle)` | `12px` | `var(--v3-shadow-lg)` | `account-switcher-open` animation |

```html
<div class="ais-dialog" role="dialog" aria-modal="true" aria-labelledby="dlg-title">
  <header class="ais-dialog__header">
    <h2 id="dlg-title">General</h2>
    <button class="ais-icon-btn" aria-label="Close">close</button>
  </header>
  <div class="ais-dialog__body"><!-- Controls --></div>
</div>
```
```css
.ais-dialog {
  width: min(760px, calc(100vw - 32px));
  max-height: min(560px, calc(100vh - 48px));
  background: var(--color-v3-dialog-surface);
  border: 1px solid var(--color-v3-dialog-border);
  border-radius: var(--radius-lg);
  box-shadow: var(--v3-shadow-dialog);
  overflow: hidden;
}
```

---

## 8. Data Tables (`/library`, `/projects`, `/api-keys`, `/docs`)

- **Structure:** Minimalist horizontal-rule table — **no vertical cell borders**, transparent header background, subtle hairline row separators (`1px solid var(--v4-border-subtle)`).
- **Header (`<th>`):** `12.25px`–`14px`, `Inter 500`, `color: var(--v4-text-secondary)`, `padding: 12px 16px` (`--docs-space-table-cell-padding`).
- **Body (`<td>`):** `14px/20px Inter 400`, `color: var(--v4-text-primary)`, optional second muted subtitle line (`12px var(--v4-text-secondary)`, e.g. `"Created by you"`), right-aligned timestamp + `⋮` row action menu.
- **Row hover:** `background: var(--docs-table-row-hover-bg)` (`#f7f7f7` light / `#252525` dark).

```css
.ais-table { width: 100%; border-collapse: collapse; font: 400 14px/20px var(--font-family-ui); }
.ais-table th {
  text-align: left; font-weight: 500; font-size: 13px; color: var(--v4-text-secondary);
  padding: 12px 16px; border-bottom: 1px solid var(--v4-border-subtle);
}
.ais-table td {
  padding: 14px 16px; color: var(--v4-text-primary);
  border-bottom: 1px solid var(--v4-border-subtle); vertical-align: middle;
}
.ais-table tbody tr:hover { background: var(--docs-table-row-hover-bg); }
```

---

## 9. Chips, Badges, Code Blocks & Callouts

- **Suggestion Chips (`/apps`):** `height: 39px`, `padding: 8px 16px`, `border-radius: 9999px`, `background: #282828` (dark), `color: #ffffff`, `14px Inter 500`, leading colorful semantic icon (`18px` green/blue/purple/amber).
- **Active Tool Pill (Playground composer):** `background: var(--color-v3-button-container-accent)` (`#dbeafe` light / `#393f51` dark), `color: var(--v4-text-link)`, `border-radius: 9999px`, leading brand icon + label + trailing `×` dismiss.
- **Status Badges (`PRO`, `• Free tier`):** `height: 22px`, `padding: 0 8px`, `border-radius: 9999px` (or `4px` for `PRO`), `11px`–`12px Inter 500`, `background: var(--v4-bg-subtle)`.
- **Tabbed Code Block (`/docs`):** Intentionally **always dark (`color-scheme: dark`, `#1f1f1f` surface)** even in Light Mode! Header bar has language tabs (`Agents | Python | JavaScript | REST`, `2px` bottom active underline `#ffffff`) + right Copy button; body uses `"DM Mono", monospace`, `14px/22px`, `padding: 16px 20px`, `border-radius: 12px`.
- **Markdown Callout Alerts:** `border-radius: 12px` (`--docs-callout-radius`), `padding: 14px 16px`, using the 5 exact semantic foreground/background pairs (`--color-markdown-alert-{note|tip|important|warning|caution}` and `*-bg` — all verified ≥ 5.3:1 WCAG AA in both Light and Dark modes).
