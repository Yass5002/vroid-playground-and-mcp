# Google AI Studio — Motion, Loading, Skeletons & Intro Choreography

> Companion specification to [DESIGN_TOKENS.md](file:///home/yassine/aistudio-design-system/DESIGN_TOKENS.md).
> Every rule, duration, cubic-bezier curve, gradient stop, and `@keyframes` definition below was extracted verbatim from the **177 unique stylesheets (1.73 MB CSS)** harvested across live Google AI Studio routes (`165` distinct `@keyframes`, `504` loading/skeleton/animation rules, `103` `prefers-reduced-motion` blocks).

---

## 1. Motion Philosophy & Easing Curves

AI Studio's v4 motion language pairs **snappy, weightless deceleration** for UI controls with **atmospheric, organic blur/bloom transitions** for brand entry and AI generation states.

| Semantic Token | Exact CSS Value | Usage Count in Source | Where Used |
|---|---|---:|---|
| `ease-v4-out` | `cubic-bezier(0.23, 1, 0.32, 1)` | 926× | Primary AI Studio v4 UI easing — popovers, prompt reveal masks, carousel arrows, panels, chips, sidebar transitions |
| `ease-v4-smooth` | `cubic-bezier(0.22, 1, 0.36, 1)` | 553× | Brand hero choreography (`jelly-logo-enter`), model intro badges, floating cards |
| `ease-m3-standard` | `cubic-bezier(0.4, 0, 0.2, 1)` | 284× | Angular Material / MDC components (dialogs, menus, ripple, form fields, switches) |
| `ease-m3-emphasized` | `cubic-bezier(0.2, 0, 0, 1)` | 202× | Carousel swipe-track snap (`0.45s`), drawer open/close, zero-state panel docking |
| `ease-m3-accelerate` | `cubic-bezier(0.4, 0, 0.2, 0)` | 103× | Exit animations (`_mat-menu-exit`, popover dismiss) |
| `ease-dramatic` | `cubic-bezier(0.77, 0, 0.175, 1)` | 72× | Full-stage sweeps, 2026 Wrapped / Passport stage transitions |
| `ease-eclipse-in` | `cubic-bezier(0.33, 0, 0.2, 1)` | 36× | Composer eclipse glow activation (`0.55s`) |
| `ease-spring-overshoot` | `cubic-bezier(0.175, 0.885, 0.32, 1.25)` | 30× | Chip pop-in, badge checkmark settle, playful icon bounces |
| `ease-sharp-decel` | `cubic-bezier(0.16, 1, 0.3, 1)` | 20× | Quick-preview panel slide-in, modal entrance |

### Duration Scale

| Token | Value | Use Case |
|---|---|---|
| `duration-instant` | `100ms`–`150ms` | Hover fills, icon color swaps, tooltip show/hide, focus outlines |
| `duration-ui` | `200ms` | Carousel arrow reveal, dot opacity, button states, dropdown open |
| `duration-panel` | `300ms` | Skeleton fade-out (`opacity .3s ease`), passport loading enter, side panels |
| `duration-choreo` | `450ms`–`500ms` | Carousel swipe snap (`450ms`), hero word blur-in (`500ms`), prompt shimmer mask (`500ms`) |
| `duration-brand-enter` | `650ms` | Jelly logo spring/blur entrance (`0.65s`) |
| `duration-spinner` | `1400ms` | OaaS SVG circular spinner (`1.4s`) |
| `duration-skeleton` | `1500ms`–`1700ms` | `ms-skeleton` (`1.5s ease-in-out`), `.loading-shimmer` / `.skeleton` (`1.7s linear`) |
| `duration-ambient` | `3800ms`–`6000ms` | Composer eclipse breathe (`3.8s`), waiting metallic text (`4s`), generating 4-color shimmer (`5s`), GM3 indeterminate progress (`6s`) |

---

## 2. Skeleton Loading Systems (All 4 Production Variants)

AI Studio uses **4 distinct skeleton implementations** depending on context. Replicate the exact one for the matching surface:

### 2A. Component Skeleton (`ms-skeleton` & Empty-State Tile Skeleton)
Used on Build home (`My apps` / `Gallery` filter bar + 4-card grid skeletons) and Playground template tiles.

- **Tokens:**
  - `--color-skeleton-shimmer`: `rgba(199, 199, 199, 0.2)` (Light) / `rgba(199, 199, 199, 0.1)` (Dark)
  - `--color-skeleton-shimmer-highlight`: `rgba(199, 199, 199, 0.4)` (Light) / `rgba(199, 199, 199, 0.2)` (Dark)
- **Exact CSS:**
```css
@keyframes shimmer {
  0% { background-position: 200% 0; }
  to { background-position: -200% 0; }
}

.ms-skeleton {
  display: block;
  background: linear-gradient(
    90deg,
    var(--color-skeleton-shimmer) 25%,
    var(--color-skeleton-shimmer-highlight) 50%,
    var(--color-skeleton-shimmer) 75%
  );
  background-size: 200% 100%;
  animation: shimmer 1.5s ease-in-out infinite;
}
```

#### Exact Build Home Skeleton Geometry (Verified Live)
- **Filter bar skeleton (`.apps-filter-bar-skeleton`):** `display: inline-flex; align-items: center; gap: 4px; padding: 2px; border-radius: 9999px; background: var(--color-v3-surface-container); border: 1px solid var(--color-v3-outline-var); pointer-events: none;`
  - Tab pill slots (`.apps-filter-tab-skeleton`): `height: 32px; padding: 0 12px;` (3 pill bars inside)
- **App card skeleton (`.app-card-skeleton`):**
  - Desktop: `width: 100%; height: 289px; padding: 8px; gap: 8px; border-radius: 20px; border: 1px solid transparent; display: flex; flex-direction: column; overflow: hidden;`
  - Mobile/Recent grid (`.recent-apps-grid .app-card-skeleton`): `height: auto; padding: 4px; gap: 4px; border-radius: 24px;` with thumbnail `aspect-ratio: 3 / 4;`
- **Analytics / Publish status slots:** `height: 28px` desktop (`32px × 32px` mobile).

### 2B. Diagonal Moving-Gradient Skeleton (`.skeleton` & `.loading-shimmer`)
Used for list rows, model picker items, and inline content blocks.

- **Tokens:**
  - `--color-loading-background`: `#f5f5f5` (Light) / `#252525` (Dark)
  - `--color-loading-background-contrast`: `#eaeaea` (Light) / `#707070` (Dark)
- **Exact CSS:**
```css
@keyframes moving-gradient {
  0% { background-position: -400px 0; }
  to { background-position: 400px 0; }
}

.skeleton,
.loading-shimmer {
  background: linear-gradient(
    290deg,
    var(--color-loading-background) 40%,
    var(--color-loading-background-contrast) 50%,
    var(--color-loading-background) 60%
  );
  background-size: 800px;
  animation: moving-gradient 1.7s linear infinite forwards;
  color: transparent;
  user-select: none;
}

.skeleton { border-radius: 4px; display: block; }
.loading-shimmer { border-radius: 8px; height: 24px; margin: 2px 0; }

/* List item skeleton geometry */
.skeleton-item { cursor: default; pointer-events: none; }
.skeleton-item .item-label.skeleton { width: 50%; height: 16px; margin-bottom: 6px; }
.skeleton-item .item-description.skeleton { width: 50%; height: 12px; }
```

### 2C. Static Surface Placeholder (`.preview-card--skeleton`)
Used inside Build preview / modal shells where animation is suppressed:
```css
.preview-card--skeleton {
  background: var(--color-v3-surface-container-high); /* #f7f7f7 light | #252525 dark */
}
```

### 2D. Content Library / Drive Picker Loading Overlay
```css
.content-library.loading .picker-loading-container {
  display: flex;
  position: absolute;
  inset: 0;
  align-items: center;
  justify-content: space-evenly;
  background-color: #f0f4f9; /* Light */
}
.dark-mode.loading .picker-loading-container {
  background-color: #282a2c; /* Dark */
}
```

---

## 3. Spinner & Progress Indicator Systems (All 3 Variants)

### 3A. Bootstrap / Full-View OaaS Spinner (`.oaas-spinner`)
Shown during initial route hydration (e.g., Dashboard / Projects / Build Workspace boot).
```css
@keyframes oaas-rotator {
  0% { transform: rotate(0deg); }
  100% { transform: rotate(270deg); }
}
@keyframes oaas-dash {
  0% { stroke-dashoffset: 187; }
  50% { stroke-dashoffset: 46.75; transform: rotate(135deg); }
  100% { stroke-dashoffset: 187; transform: rotate(450deg); }
}

.oaas-spinner {
  animation: oaas-rotator 1.4s linear infinite;
  display: block;
  margin-bottom: 16px;
}
.oaas-spinner-path {
  stroke-dasharray: 187;
  stroke-dashoffset: 0;
  transform-origin: center;
  animation: oaas-dash 1.4s ease-in-out infinite;
  stroke: #4285F4; /* Google Blue */
}
```

### 3B. Material 3 (GM3) Indeterminate Circular Progress (`gm3-cpi-*`)
4-layer synchronized SVG indicator (`40px` diameter, `4px` stroke, `4px` active/track gap, `6s` full cycle):
- Outer spinner: `animation: gm3-cpi-rotate 6s linear infinite` (`-90deg` → `990deg`)
- Stepped container: `animation: gm3-cpi-container-rotate 6s ease infinite` (stops at `0deg`, `90deg`, `180deg`, `270deg`, `1turn`)
- Active arc: `animation: gm3-cpi-active-grow 6s ease infinite` (grows `16%` → `87%` → `16%` of circumference)
- Background track: `animation: gm3-cpi-track-grow 6s ease infinite` (shrinks inversely `84%` → `13%` → `84%` maintaining exact `4px` gap!)

### 3C. Inline Button / Menu / Import Spinners
- **Simple rotation:** `@keyframes spin` / `add-menu-busy-spin` / `composer-mic-spin` (`0deg → 1turn`)
- **Compact SVG dash (`20px` icon scale):**
```css
@keyframes dash {
  0% { stroke-dasharray: 1, 56; stroke-dashoffset: 0; }
  50% { stroke-dasharray: 28, 29; stroke-dashoffset: -15; }
  to { stroke-dasharray: 1, 56; stroke-dashoffset: -56; }
}
```
- **Import modal card (`.import-loading-container`):** `display: flex; flex-direction: column; align-items: center; gap: 12px; padding: 20px; border-radius: 16px; background: var(--color-v3-surface-container); box-shadow: var(--v3-shadow-lg);`

---

## 4. AI Thinking, Streaming & Generation Text Shimmers

AI Studio distinguishes **passive waiting**, **active AI generation**, and **prompt text injection** using 3 bespoke text-clip / mask shimmers:

### 4A. Active Generation 4-Color Google Spectrum Shimmer (`.generating-title`, `.generating-icon`)
Sweeps Google Blue (`#7bacf8`), Green (`#5ec47a`), Yellow (`#fcd462`), and Rose (`#e8b8b5`) through muted label ink:
```css
@keyframes shimmer-cycle {
  0% { background-position: 100% 0; }
  to { background-position: 0 0; }
}

.generating-title,
.generating-icon {
  display: inline-block;
  background: linear-gradient(
    90deg,
    var(--color-v3-chat-separator) 0%,
    var(--color-v3-chat-separator) 19%,
    #7bacf8 23%, #7bacf8 27%,
    var(--color-v3-chat-separator) 31%, var(--color-v3-chat-separator) 37%,
    #5ec47a 41%, #5ec47a 45%,
    var(--color-v3-chat-separator) 49%, var(--color-v3-chat-separator) 55%,
    #fcd462 59%, #fcd462 63%,
    var(--color-v3-chat-separator) 67%, var(--color-v3-chat-separator) 71%,
    #e8b8b5 75%, #e8b8b5 79%,
    var(--color-v3-chat-separator) 83%, var(--color-v3-chat-separator) 100%
  );
  background-size: 500% 100%;
  -webkit-background-clip: text;
  background-clip: text;
  -webkit-text-fill-color: transparent;
  animation: shimmer-cycle 5s linear infinite;
}
```

### 4B. Waiting / Thinking Metallic Sweep (`.waiting-for-message`)
Used in Build Workspace while waiting for assistant response (`4s linear infinite`):
```css
@keyframes shimmer-metallic {
  0% { background-position: 200% 0; }
  to { background-position: -200% 0; }
}

.waiting-for-message {
  font: 400 14px/21px var(--font-family-ui);
  background: linear-gradient(
    90deg,
    var(--color-v3-text-var) 0%,
    var(--color-v3-text-var) 25%,
    #ffffff 50%,
    var(--color-v3-text-var) 75%,
    var(--color-v3-text-var) 100%
  );
  background-size: 200% 100%;
  -webkit-background-clip: text;
  background-clip: text;
  -webkit-text-fill-color: transparent;
  animation: shimmer-metallic 4s linear infinite;
}
```

### 4C. Prompt Suggestion Text Wipe-In (`.prompt-shimmer`, LTR + RTL)
Used when clicking "Surprise me" or a suggestion chip fills the prompt composer:
```css
@keyframes prompt-text-shimmer-in-a {
  0% { mask-position: 100% 0; }
  to { mask-position: 0 0; }
}

.prompt-shimmer .text-wrapper {
  mask-image: linear-gradient(
    100deg,
    #000, #000 34%,
    rgba(0, 0, 0, 0.55) 44%,
    #000 52%,
    rgba(0, 0, 0, 0.35) 60%,
    transparent 70%
  );
  mask-size: 300% 100%;
  animation: prompt-text-shimmer-in-a 0.5s cubic-bezier(0.23, 1, 0.32, 1) forwards;
}
/* RTL reverses gradient to 260deg */
```

---

## 5. Brand Hero Entrance, Composer Eclipse Glow & Loading Carousel

### 5A. Jelly Logo & Word-by-Word Blur Reveal (Build & Playground Zero-State)
Observed live on `/apps` (`Build your ideas with Gemini`) and `/prompts/new_chat` (`Build with Gemini Neon`):
- **Jelly Logo (`.jelly-logo-entrance`):** `56px × 56px`, `animation: jelly-logo-enter 0.65s cubic-bezier(0.22, 1, 0.36, 1) both;`
  - `0%`: `filter: blur(8px); opacity: 0; transform: translateY(10px) scale(0.76);`
  - `65%`: `filter: blur(0); opacity: 1; transform: translateY(-2px) scale(1.04);`
  - `100%`: `filter: none; opacity: 1; transform: none;`
  - **Low-power / Mobile fallback (`jelly-logo-enter-simple`):** identical translate/scale curve with **no `filter: blur()`**!
- **Hero Word Reveal (`.hero-word`):** Each word is wrapped in `<span class="hero-word">` with staggered `animation-delay`, running `hero-word-fade 0.5s ease-out forwards`:
  - `0%`: `opacity: 0; filter: blur(10px);` → `100%`: `opacity: 1; filter: blur(0);`
  - Fallback (`hero-word-fade-simple`): pure opacity `0 → 1` without blur.

### 5B. Composer 4-Color Atmospheric Eclipse Glow (`.composer-eclipse-glow`)
Subtle glowing horizon halo hovering `36px` above the active prompt composer:
- **Container:** `position: absolute; top: -36px; inset-inline: 6%; height: 74px; pointer-events: none; z-index: 0;`
- **Inactive → Active:** `opacity: 0; transform: translateY(7px) scale(0.985)` → `opacity: var(--v4-eclipse-opacity)` (`0.24` light / `0.36` dark), `transform: translateY(0) scale(1)` over `0.55s cubic-bezier(0.33, 0, 0.2, 1)`.
- **Layer 1 (`.composer-eclipse-ambient`):** `filter: blur(18px); opacity: 0.88; animation: composer-eclipse-breathe 3.8s ease-in-out infinite;`
  - Gradient: `linear-gradient(98deg, #3186ff 14%, #3186ff 36%, #ff4641 53%, #fc0 67%, #0ebc5f 80%, #3186ff 93%)`
  - Mask: `radial-gradient(ellipse 46% 34% at 50% 68%, #000 18%, rgba(0,0,0,.74) 45%, rgba(0,0,0,.24) 68%, rgba(0,0,0,.04) 82%, transparent 90%)`
- **Layer 2 (`.composer-eclipse-crest`):** `filter: blur(10px); opacity: 0.76; animation: composer-eclipse-crest 3.8s ease-in-out infinite;` (drifts horizontally `-1.5% → +1.5%`, `scaleX(.97 → 1.03)`)
  - Gradient: `linear-gradient(96deg, #3186ff 16%, #3186ff 38%, #ff4641 55%, #fc0 69%, #0ebc5f 81%, #3186ff 93%)`
  - Mask: `radial-gradient(ellipse 43% 23% at 50% 63%, #000 16%, rgba(0,0,0,.7) 46%, rgba(0,0,0,.18) 72%, transparent 90%)`

### 5C. Build App Workspace Loading Tips Carousel
Observed live on `/apps/<id>` (`Loading your app` / `Enjoy these tips while you wait`):
- **Wrapper (`.carousel-wrapper`):** `height: 520px` desktop → `480px` medium → `450px` compact.
- **Viewport edge fade mask (`.carousel-viewport`):** `mask-image: linear-gradient(90deg, transparent 0, #000 8%, #000 92%, transparent)` (`6%` / `94%` on narrower viewports).
- **Track swipe physics (`.carousel-track`):** `transform: translateX(var(--swipe-offset, 0)); transition: transform 0.45s cubic-bezier(0.2, 0, 0, 1);` (`transition: none` while `.is-swiping`).
- **Floating Arrows (`.carousel__arrow`):** `32px × 32px` circle, `backdrop-filter: blur(10px)`, hidden (`opacity: 0; scale(.94)`) until `:hover` or `:focus-within`, revealed in `0.2s cubic-bezier(0.23, 1, 0.32, 1)`.
- **Auto-advance clock (`.carousel__clock`):** pauses automatically on `:hover` and `:focus-within`.
- **Zero-state docking transitions:** `zeroStateChatIn` (`translateY(8px)`), `zeroStatePreviewReveal` (`translate3d(24px,0,0) scale(.985)`), `zeroStateChatDockLeft`, `zeroStateBorderIn`.

---

## 6. Live Audio & Multimodal Micro-Animations

| Animation | Exact Keyframe Behavior | Usage |
|---|---|---|
| `composer-mic-bars` | `scaleY(0.4) ↔ scaleY(1)` | Voice dictation input equalizer bars |
| `preview-live-eq` | `scaleY(0.42) ↔ scaleY(1.18)` | Live Audio preview card equalizer |
| `eqBounce` | `scaleY(0.32) ↔ scaleY(1)` | Audio nav / playback indicator bars |
| `preview-live-wave-breathe` | `scaleY(0.6) ↔ scaleY(1.15)` | Continuous voice waveform breathing |
| `preview-live-ripple` | `scale(0.92, opacity 0)` → `scale(1, opacity .34)` → `scale(1.48, opacity 0)` | Live session pulse ring |
| `account-switcher-open` | `opacity: 0; scale(.95) translateY(-4px)` → `1 / none` | Account popover entrance |
| `orchestrator-composer-popover-in` | `opacity: 0; translateY(4px) scale(.96)` → `1 / none` | Composer `+` / mode popover entrance |
| `v2-chip-in` / `chip-in` | `opacity: 0; scale(.8)` → `opacity: 1; scale(1)` | Suggestion & tool chips entrance |

---

## 7. Reduced Motion (`prefers-reduced-motion: reduce`)

AI Studio includes **103 dedicated `prefers-reduced-motion` blocks** across its stylesheets:
- **Gated animations:** Hover lifts, parallax drifts, eclipse breathing, and shimmer sweeps are wrapped in `@media (prefers-reduced-motion: no-preference)`.
- **Explicit disable rules:** Under `@media (prefers-reduced-motion: reduce)`:
  - `.composer-eclipse-layer` → `animation: none; will-change: auto;` and `.composer-eclipse-glow` → `transition: none;`
  - `.prompt-shimmer .text-wrapper` → `mask-image: none; animation: none;`
  - `.gallery-apps-section ms-skeleton` → `animation: none;`
  - `.carousel__arrow` → stays statically visible (`opacity: 1; transform: translateY(-50%);`) rather than fading/scaling on hover.
  - Blur-heavy entrances (`hero-word-fade`, `jelly-logo-enter`) swap to non-blur simple fades or instant visibility.

---

## 8. Complete Index of All 165 `@keyframes` Found in Source

Grouped by functional family (stripped of Angular `_ngcontent-ng-c*` scoping prefixes):

- **Skeletons & Shimmers (12):** `shimmer`, `shimmer-cycle`, `shimmer-metallic`, `empty-skeleton-shimmer`, `moving-gradient`, `passport-label-shimmer`, `prompt-text-shimmer-in-a`, `prompt-text-shimmer-in-b`, `prompt-text-rtl-shimmer-in-a`, `prompt-text-rtl-shimmer-in-b`, `bananaGlint`, `ms-alt-view-tab-glyph-glint`
- **Spinners & Progress (11):** `oaas-rotator`, `oaas-dash`, `gm3-cpi-rotate`, `gm3-cpi-container-rotate`, `gm3-cpi-active-grow`, `gm3-cpi-track-grow`, `spin`, `rotate`, `dash`, `add-menu-busy-spin`, `codicon-spin`, `progress`
- **Hero, Brand & Model Intro Choreography (33):** `jelly-logo-enter`, `jelly-logo-enter-simple`, `hero-word-fade`, `hero-word-fade-simple`, `spark-draw-in`, `model-intro-badge-gradient`, `model-intro-check-enter`, `model-intro-chip-enter`, `model-intro-chip-exit`, `model-intro-chip-icon-float`, `model-intro-chip-icon-orbit`, `model-intro-chip-icon-pulse`, `model-intro-chip-icon-spin`, `model-intro-chip-splash-word-fade`, `model-intro-chip-width-cycle`, `model-intro-chip-width-cycle-shrink`, `model-intro-label-cycle`, `model-intro-label-cycle-shrink`, `model-intro-label-enter`, `model-intro-launch-icon-emerge`, `model-intro-launch-label-glide`, `model-intro-launch-orb-settle`, `model-intro-launch-seed-breathe`, `model-intro-launch-seed-exit`, `model-intro-launch-seed-spark-exit`, `model-intro-launch-track-enter`, `model-intro-single-chip-intro`, `model-intro-sparkle-drift`, `model-intro-sparkle-shimmer`, `model-intro-splash-bubble-morph`, `model-intro-splash-bubble-rise`, `model-intro-splash-morph`, `wrapped-entry-reveal`
- **Composer, Eclipse & Gradient Borders (15):** `composer-eclipse-breathe`, `composer-eclipse-crest`, `composer-mic-bars`, `composer-mic-spin`, `rotate-gradient`, `rotate-gradient-v2`, `rotate-promo-card-border-hover`, `rotate-promo-card-border-idle`, `ms-rotate-halo-angle`, `subtle-glow`, `floatingPromptCardEnter`, `floatingPromptPlaceholderEnter`, `floatingPromptSparkSpin`, `max-burst`, `pulse`
- **Live Audio / Camera / Screen Previews (17):** `preview-live-cam-body`, `preview-live-cam-brackets`, `preview-live-cam-dot`, `preview-live-cam-rec`, `preview-live-eq`, `preview-live-mic-capsule`, `preview-live-mic-cradle`, `preview-live-mic-stem`, `preview-live-music-glyph`, `preview-live-ripple`, `preview-live-ripple-playing`, `preview-live-screen-arrow`, `preview-live-screen-scan`, `preview-live-screen-ui`, `preview-live-wave-breathe`, `preview-live-wave-breathe-secondary`, `preview-live-wave-phase`, `eqBounce`
- **Empty States, Zero-State & Carousels (20):** `empty-accordion-enter`, `empty-arrive`, `empty-art-drift`, `empty-detect`, `empty-halo`, `empty-halo-breathe`, `empty-halo-sway`, `empty-halo-visit`, `empty-preview-media-enter`, `empty-push-in`, `empty-reveal`, `gallery-reveal`, `carousel-clock`, `card-position-settle-in`, `zeroStateBorderIn`, `zeroStateChatDockLeft`, `zeroStateChatIn`, `zeroStatePreviewReveal`, `zeroStateSlideDown`, `scrolling-animation`
- **Overlays, Menus, Tooltips & Subpanels (24):** `_mat-menu-enter`, `_mat-menu-exit`, `_mat-select-enter`, `_mat-select-exit`, `_mat-autocomplete-enter`, `_mat-form-field-subscript-animation`, `_mat-sort-header-recently-cleared-ascending`, `_mat-sort-header-recently-cleared-descending`, `mat-mdc-tooltip-show`, `mat-mdc-tooltip-hide`, `account-switcher-open`, `add-menu-main-leave`, `add-menu-main-reenter`, `add-menu-subpanel-enter`, `add-menu-subpanel-leave`, `autocomplete-fade-in`, `orchestrator-composer-popover-in`, `orchestrator-composer-popover-out`, `quick-preview-backdrop-in`, `quick-preview-label-in`, `quick-preview-panel-slide-in`, `hostEnter`, `fadeIn`, `fadeOut`
- **Micro-interactions, Chips, Modes & Editors (33):** `chip-in`, `v2-chip-in`, `fadein`, `fadeInScaleUp`, `scaleIn`, `slideDown`, `slideInFromLeft`, `slideInFromRight`, `slideInFromTop`, `slideInUp`, `slideOutDown`, `disperse-to-highlight`, `fade-to-rotating`, `mode-thumb-bounce`, `mode-track-rise`, `mode-track-rise-out`, `mode-track-sway`, `ms-alt-view-tab-card-flip-twice`, `ms-alt-view-tab-icon-flip-twice`, `passport-foil-irid-drift`, `passport-foil-pool-drift`, `passport-loading-enter`, `cdk-text-field-autofill-start`, `cdk-text-field-autofill-end`, `monaco-cursor-expand`, `monaco-cursor-phase`, `monaco-cursor-smooth`, `monaco-findInput-highlight-0`, `monaco-findInput-highlight-1`, `monaco-findInput-highlight-dark-0`, `monaco-findInput-highlight-dark-1`
