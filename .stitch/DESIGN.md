---
name: QFlow
colors:
  background: '#eef0f3'
  on-background: '#111318'
  surface: '#ffffff'
  surface-container-low: '#f6f7f9'
  surface-container: '#eef0f4'
  surface-container-high: '#f3f5f8'
  on-surface: '#111318'
  on-surface-variant: '#525866'
  outline: '#d5d9e2'
  outline-variant: '#e6e8ee'
  outline-assistive: '#cbd5e1'
  focus-ring: '#4f6bff'
  primary: '#111318'
  on-primary: '#ffffff'
  dark-background: '#09090b'
  dark-surface: '#18181b'
  dark-surface-recessed: '#27272a'
  dark-outline: '#27272a'
  dark-on-surface: '#f5f6f8'
  dark-on-surface-variant: '#a1a7b3'
  action-next: '#065f46'
  on-action-next: '#ffffff'
  action-next-lip: '#022c22'
  action-recall: '#1e40af'
  on-action-recall: '#ffffff'
  action-recall-lip: '#172554'
  action-skip: '#f59e0b'
  on-action-skip: '#111318'
  action-skip-lip: '#b45309'
  action-specific: '#6d28d9'
  on-action-specific: '#ffffff'
  action-specific-lip: '#4c1d95'
  action-forward: '#111318'
  on-action-forward: '#ffffff'
  action-forward-lip: '#000000'
  alert-turn-bg: '#ecfdf5'
  alert-turn-border: '#065f46'
  alert-turn-ink: '#111318'
  alert-turn-accent: '#065f46'
  error: '#991b1b'
  on-error: '#ffffff'
  error-container: '#fef2f2'
typography:
  ticket-display:
    fontFamily: JetBrains Mono
    fontSize: 80px
    fontWeight: '700'
    lineHeight: 84px
    letterSpacing: -0.02em
    exempt: true
  page-title:
    fontFamily: Plus Jakarta Sans
    fontSize: 26px
    fontWeight: '700'
    lineHeight: 30px
    letterSpacing: -0.02em
    exempt: true
  body-lg:
    fontFamily: Plus Jakarta Sans
    fontSize: 18px
    fontWeight: '600'
    lineHeight: 24px
    letterSpacing: -0.01em
  body-base:
    fontFamily: Plus Jakarta Sans
    fontSize: 15px
    fontWeight: '400'
    lineHeight: 22px
    letterSpacing: '0'
  body-sm:
    fontFamily: Plus Jakarta Sans
    fontSize: 13.5px
    fontWeight: '500'
    lineHeight: 20px
    letterSpacing: '0'
  table-compact:
    fontFamily: Plus Jakarta Sans
    fontSize: 13px
    fontWeight: '500'
    lineHeight: 18px
    letterSpacing: '0'
    note: '4th compact step restricted to dense Admin/NOC data tables'
  code-ticket:
    fontFamily: JetBrains Mono
    fontSize: 16px
    fontWeight: '700'
    lineHeight: 22px
    letterSpacing: 0.02em
rounded:
  sm: 0.5rem
  control: 0.75rem
  assistive: 1rem
  card: 1.25rem
  panel: 1.5rem
  full: 999px
spacing:
  unit: 4px
  xs: 4px
  sm: 8px
  md: 16px
  lg: 24px
  xl: 32px
  gutter: 16px
  margin-mobile: 16px
  margin-desktop: 24px
---

# Design System: QFlow (Assistive Virtual Queue SaaS)

## 1. Visual Theme, Polarity Lock & Assistive Philosophy

QFlow is an assistive, multi-tenant virtual queue SaaS designed for high-glare reception desks, low-vision or elderly patients, low-digital-fluency operators, and 10+ hour continuous lobby displays. Its visual system reconciles **Editorial Light** clarity (`#eef0f3` canvas, `#ffffff` cards, `#111318` ink) with **Sober Dark** telemetry (`#09090b` canvas, `#18181b` cards, `#f5f6f8` ink) under strict **WCAG 2.1 AAA (`>= 7:1`)** contrast and **Anti-AI-Slop** discipline.

All legacy CRM, chat-bubble, Kanban, mascot, and neon-lime artifacts from earlier drafts are retired.

### Operational Polarity Lock (by Role)

| Surface / View | Polarity Rule | Rationale |
|---|---|---|
| **Visão 1 — Totem & Celular do Paciente** | **Locked Light Assistive (WCAG AAA)** | Eliminates screen glare and fingerprint reflections under bright lobby lighting; prevents accidental dark-mode toggling on unattended kiosks. |
| **Visão 2 — Painel da Mesa (Atendente)** | **Locked Light Assistive (WCAG AAA)** | Guarantees uniform readability across shifts so morning and afternoon operators never think the system broke or changed. |
| **Visão 3 — Modo TV de Salão** | **Sober Dark default + optional Light Mode toggle** | Sober Dark (`#09090b`) reduces ambient glare in normal waiting rooms; Light Mode toggle rescues sunlit lobbies facing glass doors/windows. |
| **Visão 3 — Modo NOC Gerencial** | **Locked Sober Dark** | High-contrast wallboard telemetry (`#09090b` / `#18181b`) optimized for continuous supervisory monitoring. |
| **Visão 4 — Dashboard Admin** | **Editorial Light default + optional Dark Mode toggle** | Calm operational workspace (`#eef0f3` / `#ffffff`) with optional dark preference for management desktops. |

---

## 2. Color Palette, Verified WCAG AAA Calibration & Queue Swatches

Every legible text/surface pairing and tactile button meets or exceeds **WCAG 2.1 AAA (`>= 7.0:1` for normal text; `>= 4.5:1` for large text)**.

> [!IMPORTANT]
> Draft hexes `#059669` on white (`3.77:1`), `#d97706` on white (`3.19:1`), and `#868c98` on white (`3.38:1`) fail WCAG AAA and are **prohibited** for button fills or readable text.

### Verified Core & Operational Tokens

| Role | Foreground / Ink | Background / Surface | Tactile 4px Lip | Contrast Ratio | WCAG Tier |
|---|---|---|---|---|---|
| Editorial / Assistive Primary Text | `#111318` | `#ffffff` | — | `18.58:1` | AAA |
| Editorial Canvas Text | `#111318` | `#eef0f3` | — | `16.28:1` | AAA |
| Secondary Text (Minimum Gray) | `#525866` | `#ffffff` | — | `7.13:1` | AAA |
| Secondary Text on Canvas | `#525866` | `#eef0f3` | — | `6.24:1` | AAA-lg / AA |
| Sober Dark Primary Text (TV / NOC) | `#f5f6f8` | `#09090b` | — | `18.40:1` | AAA |
| Sober Dark Card Text | `#f5f6f8` | `#18181b` | — | `16.38:1` | AAA |
| Sober Dark Secondary Text | `#a1a7b3` | `#09090b` / `#18181b` | — | `8.24:1` / `7.33:1` | AAA |
| **Chamar próxima pessoa** (Emerald) | `#ffffff` | `#065f46` | `#022c22` | `7.68:1` | AAA |
| **Chamar de novo** (Cobalt) | `#ffffff` | `#1e40af` | `#172554` | `8.72:1` | AAA |
| **Pular esta senha** (Amber) | `#111318` | `#f59e0b` | `#b45309` | `8.65:1` | AAA |
| **Chamar senha específica** (Violet) | `#ffffff` | `#6d28d9` | `#4c1d95` | `7.10:1` | AAA |
| **Concluir e encaminhar** (Multi-Etapa) | `#ffffff` | `#111318` | `#000000` | `18.58:1` | AAA |
| **Admin Primary Pill CTA** | `#ffffff` | `#111318` | — | `18.58:1` | AAA |
| **Alerta "Chegou a sua vez"** (Celular) | `#111318` / `#065f46` | `#ecfdf5` (`#065f46` border) | — | `17.64:1` / `7.29:1` | AAA |
| Destructive / Error | `#ffffff` | `#991b1b` | — | `8.31:1` | AAA |
| Keyboard Focus Ring | `#4f6bff` | — | — | `3px` outline + halo | — |

### 8 Curated AAA Queue Swatches (`+ Nova Fila`)

Free `<input type="color">` pickers are **prohibited** so dynamic **Filas** can never break contrast on the **Totem**, **TV de Salão**, or **NOC Gerencial**. Admins choose from 8 pre-calibrated swatches with paired Light and Dark tokens:

| Swatch Key | Default Queue | Light Token (Stripe / Badge Fill) | Light Contrast (with `#ffffff` or `#111318`) | Dark Card Accent (on `#18181b`) | Dark Card Contrast |
|---|---|---|---|---|---|
| `crimson` | `E` — Especial 80+ | `#991b1b` (ink `#ffffff`) | `8.31:1` (AAA) | `#fca5a5` | `9.33:1` (AAA) |
| `cobalt` | `P` — Prioridade Legal 60+ | `#1e40af` (ink `#ffffff`) | `8.72:1` (AAA) | `#93c5fd` | `9.82:1` (AAA) |
| `emerald` | `G` — Atendimento Geral | `#065f46` (ink `#ffffff`) | `7.68:1` (AAA) | `#34d399` | `9.22:1` (AAA) |
| `teal` | `R` — Retirada Rápida | `#115e59` (ink `#ffffff`) | `7.58:1` (AAA) | `#2dd4bf` | `9.52:1` (AAA) |
| `amber` | Custom | `#f59e0b` (ink `#111318`) | `8.65:1` (AAA) | `#f59e0b` | `8.25:1` (AAA) |
| `violet` | Custom | `#6d28d9` (ink `#ffffff`) | `7.10:1` (AAA) | `#c4b5fd` | `9.60:1` (AAA) |
| `rose` | Custom | `#9f1239` (ink `#ffffff`) | `8.02:1` (AAA) | `#fda4af` | `9.37:1` (AAA) |
| `slate` | Custom | `#334155` (ink `#ffffff`) | `10.35:1` (AAA) | `#cbd5e1` | `11.93:1` (AAA) |

### CSS / Tailwind `@theme` Tokens

```css
:root {
  --qf-bg: #eef0f3;
  --qf-surface: #ffffff;
  --qf-surface-low: #f6f7f9;
  --qf-surface-recessed: #eef0f4;
  --qf-surface-hover: #f3f5f8;
  --qf-ink: #111318;
  --qf-ink-muted: #525866;
  --qf-border: #e6e8ee;
  --qf-border-strong: #d5d9e2;
  --qf-border-assistive: #cbd5e1;
  --qf-focus: #4f6bff;

  --qf-action-next: #065f46;
  --qf-action-next-lip: #022c22;
  --qf-action-recall: #1e40af;
  --qf-action-recall-lip: #172554;
  --qf-action-skip: #f59e0b;
  --qf-action-skip-ink: #111318;
  --qf-action-skip-lip: #b45309;
  --qf-action-specific: #6d28d9;
  --qf-action-specific-lip: #4c1d95;
  --qf-action-forward: #111318;
  --qf-action-forward-lip: #000000;

  --qf-alert-turn-bg: #ecfdf5;
  --qf-alert-turn-border: #065f46;
  --qf-alert-turn-ink: #111318;

  --qf-font-sans: 'Plus Jakarta Sans', system-ui, -apple-system, sans-serif;
  --qf-font-mono: 'JetBrains Mono', ui-monospace, monospace;
  --qf-ease: cubic-bezier(0.22, 1, 0.36, 1);
}

[data-theme='dark'] {
  --qf-bg: #09090b;
  --qf-surface: #18181b;
  --qf-surface-recessed: #27272a;
  --qf-ink: #f5f6f8;
  --qf-ink-muted: #a1a7b3;
  --qf-border: #27272a;
  --qf-border-strong: #3f3f46;
}
```

---

## 3. Typography Discipline & `Fonte Extra Grande`

### Strict 2-Family Rule
1. **`Plus Jakarta Sans`** — Primary font for 100% of interface text, headings, buttons, tables, KPIs, charts, and live timers. All KPIs, table counts, and ticking durations (`03:42`) MUST apply `font-variant-numeric: tabular-nums` so numbers never jitter horizontally.
2. **`JetBrains Mono`** — Reserved strictly for **Senha** sequential codes (`E-012`, `P-042`), 4-digit **Atendente** PINs, device pairing codes, and technical snippets. Chosen specifically for unmistakable `0` vs `O`, `1` vs `I`, and `8` vs `B` differentiation for seniors and thermal printouts. `IBM Plex Mono` is retired.

### Size Scale & Minimum Floor
- **Maximum 3 body font-size steps**: `18px` (`body-lg`, assistive button/card labels), `15px` (`body-base`), `13.5px` (`body-sm`). A 4th compact step (`13px`) is permitted **only** inside dense Admin and NOC data tables.
- **Exempt display scales**: Primary `<h1>` titles (`26px`+), navbar `QFlow` wordmark, and giant **Senha** displays (`72px–88px` on Totem/Celular/Mesa; viewport-scaled on TV).
- **Hard floor**: **Zero text below `13px` (`0.8125rem`)** anywhere in the application.
- **Sentence case everywhere**: All UI labels, table headers, Totem queue buttons (e.g., *"Prioridade especial 80+"*), and Mesa action buttons (e.g., *"Chamar próxima pessoa"*) use **Sentence case** for faster word-shape recognition by elderly and low-vision users. Uppercase is restricted exclusively to short codes and acronyms (`P-042`, `SLA`, `TMA`, `TV`, `NOC`).

### `Fonte Extra Grande` (`[data-text-scale="xl"]`)
- Scales typography by **`+20%` to `+25%`** using safe `clamp()` bounds and proportional touch-target expansion (`min-height` and vertical padding grow alongside font size so labels never wrap out of buttons).
- **Strict Scope**: Applies **exclusively** to the three direct assistive surfaces (**Totem**, **Celular do Paciente**, and **Painel da Mesa**). **TV de Salão**, **NOC Gerencial**, and **Dashboard Admin** remain structurally unaffected so analytics, charts, and tables never break.
- **Independent Local Governance**: The **Admin** sets the **Unidade** default for the **Totem**, while patients can toggle `Fonte Extra Grande` locally on the **Totem** or **Celular**, and each **Atendente** toggles it independently on their own **Mesa** without affecting colleagues on neighboring workstations.

---

## 4. Anti-AI-Slop & Cognitive Accessibility Rules

1. **Direct Section Openings**: Start every screen and panel directly with `<h1>` or `<h2>` — **zero** pre-heading `.eyebrow` / `.kicker` labels or `ALL CAPS` metadata strips above titles.
2. **Zero Decorative Numbering**: Never prefix navigation tabs or cards with `01`, `02`, `1.`, `2.` (use plain names: *Split-Screen*, *Totem*, *Painel da Mesa*, *TV / NOC*, *Admin*).
3. **Zero Nested Card Cages**: Never place bordered cards inside bordered cards; group related details with whitespace, `1px` hairline dividers (`--qf-border`), or recessed background tint (`#eef0f4` light / `#27272a` dark).
4. **Zero Non-Interactive Badges/Chips**: Do not attach decorative pills, rounded tags, or colored chips above titles or inside cards (low-digital-fluency operators mistake colored pills for clickable buttons). Express metadata through plain typographic weight/color hierarchy; reserve bordered/pill shapes strictly for interactive controls (e.g., segmented tabs, queue filter toggles) and genuine semantic status cells inside data tables.
5. **100% Lucide Icons (Zero Emojis)**: Replace all emojis (`👵`, `♿`, `🖥️`, etc.) with crisp **Lucide Icons** (`32px` stroke `2` on Totem/Mesa; `16px–18px` on Admin/Topbar) to guarantee cross-OS rendering on budget kiosks and respectful elder UX.
6. **No Button Walls**: Mode, view, and filter switches use connected segmented controls, tabs, or switches — never clusters of separate bordered buttons.
7. **Calm Sync Telemetry (No Fake "LIVE" Pulse)**: Replace `"● ESTADO GLOBAL SINCRONIZADO"` with a quiet, static status label when healthy; highlight visually only when operator action or awareness is needed (*Modo demonstração local*, *Reconectando...*, *Offline*).
8. **Canonical Domain Vocabulary**: Code and specs strictly follow `GLOSSARY.md` (**Organização**, **Unidade**, **Mesa**, **Etapa**, **Destino**, **Passagem**, **Senha**, **Fila**, **Totem**, **TV de Salão**, **NOC Gerencial**); UI displays dynamic **Template de Nicho** labels.

---

## 5. Brand Identity (`QFlow`) & Calibrated Motion

- **Mark & Wordmark**: Minimalist inline geometric SVG flow mark paired with the **`QFlow`** wordmark (`Plus Jakarta Sans`, weight `700`/`800`, `-0.03em` tracking). No uppercase subtitle beside the logo, and no mascot.
- **Native CSS Transitions (`140ms–240ms`)**: Use native CSS / Tailwind transitions with `cubic-bezier(0.22, 1, 0.36, 1)` animating explicit properties (`transform`, `opacity`, `clip-path`). **Never** use `transition: all` / `transition-all` or `ease-in`. `framer-motion` is **not** required, keeping Smart TVs and low-RAM kiosk mini-PCs smooth over 10+ hour shifts.
- **Clinical Photosensitivity Lock (`<= 3Hz`, WCAG 2.3.1)**: Zero idle bobbing loops and **zero flashing/blinking backgrounds or borders**. Alerts (such as *"Chegou a sua vez"*) enter once smoothly (`240ms`) and hold a high-contrast static state.
- **Reduced Motion**: Honor `@media (prefers-reduced-motion: reduce)` globally alongside an explicit `[data-reduced-motion="true"]` accessibility toggle.

---

## 6. View-by-View Component Anatomy & Layout Rules

### Visão 1 — Totem & Celular do Paciente (Locked Light AAA)
- **Totem Queue Cards (`min-h: 84px`, `rounded-2xl` / `16px`)**: White `#ffffff` surface, `2px` `#cbd5e1` border, `4px` tactile bottom border (`#94a3b8` or darker shade), `8px` left vertical color stripe using the queue's curated AAA swatch, `32px` Lucide icon, **Sentence case** queue label in `#111318` (`18.58:1`), and queue prefix (`E`, `P`, `G`, `R`) in `JetBrains Mono`. Colorblind-safe and low-glare.
- **Celular "Meu Acompanhamento"**: Giant `JetBrains Mono` **Senha** (`~80px`), thick high-contrast progress bar, clear **Etapa**/**Destino** text in `Plus Jakarta Sans`.
- **Alerta "Chegou a sua vez"**: Full-screen `#ecfdf5` tint, heavy `#065f46` border, `#111318` instruction & **Mesa**/**Destino** (`17.64:1`), `#065f46` code highlight (`7.29:1`), calm `240ms` entry, zero blinking.

### Visão 2 — Painel da Mesa (Locked Light AAA)
- **Asymmetric 70/30 Layout**: 70% Command Zone | 30% *"Próximos na fila"* (filtered strictly to the **Mesa**'s active **Filas** in real engine order).
- **Current Senha Panel**: Clean `#ffffff` container (`#cbd5e1` border), giant `JetBrains Mono` code (`~88px`), plain typographic priority indicator, live `tabular-nums` service timer.
- **Tactile Action Buttons (`min-h: 76px`, `rounded-2xl`, `4px` tactile bottom lip, `32px` Lucide icons, Sentence case)**:
  1. **Chamar próxima pessoa** — `#065f46` / `#ffffff` (`#022c22` lip) — full width.
  2. **Chamar de novo** — `#1e40af` / `#ffffff` (`#172554` lip).
  3. **Pular esta senha** — `#f59e0b` / `#111318` (`#b45309` lip).
  4. **Chamar senha específica** — `#6d28d9` / `#ffffff` (`#4c1d95` lip).
  5. **Concluir e encaminhar** *(Multi-Etapa only)* — `#111318` / `#ffffff` (`#000000` lip) with Lucide `ArrowRight` icon.

### Visão 3 — TV de Salão & NOC Gerencial
- **TV de Salão**: Sober Dark (`#09090b` / `#18181b`) default with local **Light Mode** toggle for sunlit rooms. Displays current **Senha** (`JetBrains Mono`) + dynamic **Etapa**/**Mesa** label, recent calls history, and toggleable institutional video stage. Strictly excludes internal SLA/TMA metrics and sensitive patient data when LGPD Privacy Mode is active.
- **NOC Gerencial**: Locked Sober Dark (`#09090b` / `#18181b`), 4 `tabular-nums` KPI readouts, 4-column SVG flow diagram (`Entrada → Filas → Mesas/Etapa 1 → Destinos/Etapa 2+ → Desfecho`), and Recharts analytics using the calibrated dark-card queue swatches (`>= 9.2:1`).

### Visão 4 — Dashboard Admin & Split-Screen 2x2
- **Dashboard Admin**: Editorial Light (`#eef0f3` canvas, `#ffffff` `24px`-radius Bento panels, `1px` `#e6e8ee` hairline borders, optional Dark Mode toggle). Primary actions use `#111318` full-pill buttons (`min-h: 42px`). Queue creation drawer (`+ Nova Fila`) exposes only the 8 curated AAA swatches.
- **Global Topbar**: Single compact line (`QFlow` SVG mark + wordmark on left, connected segmented view switcher in center, calm connection state + `+ Emitir senha de teste` in Demo mode on right).

---

## 7. Stitch Generation Prompts

1. **Totem Assistive Screen**: "Design a locked light-mode WCAG AAA self-service kiosk screen on a `#eef0f3` canvas. At the top, display the minimalist QFlow logo and a clean Sentence-case heading without eyebrow kickers. Below, stack four `84px`-tall `16px`-rounded pure white `#ffffff` cards with `#cbd5e1` borders, a `4px` tactile bottom lip, an `8px` solid left accent stripe (crimson, cobalt, emerald, teal), a `32px` Lucide line icon, Sentence-case label in `#111318` Plus Jakarta Sans, and single-letter prefix in JetBrains Mono. Include a local 'Fonte Extra Grande' toggle at the bottom."
2. **Atendente Desk Panel (Visão 2)**: "Create an asymmetric 70/30 light-mode operator workstation on `#eef0f3`. Left column shows a crisp white card with a giant `88px` JetBrains Mono ticket code (`P-042`), a `tabular-nums` service timer, and large `76px`-tall `16px`-rounded tactile buttons with `4px` bottom borders in Sentence case: full-width `#065f46` emerald 'Chamar próxima pessoa', `#1e40af` cobalt 'Chamar de novo', `#f59e0b` amber with `#111318` ink 'Pular esta senha', `#6d28d9` violet 'Chamar senha específica', and `#111318` charcoal 'Concluir e encaminhar' with an arrow icon. Right column lists the next 6 waiting tickets in clean divided rows."
3. **NOC Gerencial Wallboard**: "Design a locked dark-mode (`#09090b` canvas, `#18181b` panels, `#27272a` borders) operational wallboard. Top row shows four clean `tabular-nums` KPI metrics in `#f5f6f8` Plus Jakarta Sans without decorative badges or pulsing dots. Center panel renders a crisp 4-column SVG queue flow diagram connecting entrances, dynamic queues, desks, and outcomes using soft calibrated dark-mode accents (`#34d399`, `#93c5fd`, `#f59e0b`, `#fca5a5`). Bottom row arranges three Recharts analytics panels with subtle `1px` gridlines."
4. **Dashboard Admin Bento**: "Build an editorial light-mode Bento grid (`#eef0f3` canvas, `#ffffff` `24px`-radius cards with `1px` `#e6e8ee` borders) using Plus Jakarta Sans. Include a single-line topbar with segmented view controls, solid `#111318` full-pill primary CTAs, dynamic queue configuration cards with SLA inputs and an 8-swatch WCAG AAA color selector (no free color picker), desk assignment rows with 4-digit JetBrains Mono PINs, and zero nested card-in-card boxes."
