# Sistema Visual QFlow e Reconciliação Assistiva (Anti-AI-Slop)

Type: grilling
Status: resolved

## Question

Reconciliar o [.stitch/DESIGN.md](../../../.stitch/DESIGN.md) e o [Requirement.md](../../../Requirement.md) aplicando a skill `/gemini-frontend-design` para eliminar *AI Slop* e definir um sistema visual único e coerente para o **QFlow**:
1. **Hierarquia de superfícies e paletas por contexto**: conciliar o canvas editorial claro (`#eef0f3`/`#ffffff`/`#111318`) com os semânticos operacionais (`Emerald`, `Cobalt Blue`, `Amber`, `Violet` para ação específica), as exigências **WCAG AAA** no **Totem** e **Painel da Mesa** (altura mínima `84px`/`76px`, borda tátil inferior `4px`, contraste >= 7:1) e o modo escuro sóbrio (`#09090B`/`#18181B`) para **TV de Salão** e **NOC Gerencial**;
2. **Disciplina tipográfica (máx. 2 famílias)**: resolver o conflito entre `Plus Jakarta Sans` + `IBM Plex Mono` (`DESIGN.md`), `JetBrains Mono` (`Requirement.md`) e a regra de no máximo 2 famílias usando `tabular-nums` para contadores/KPIs/senhas gigantes vs. leitura inequívoca de códigos alfanuméricos (`E-012`, `0` vs `O`, `I` vs `1`) para idosos, além do comportamento do toggle **Fonte Extra Grande**;
3. **Diretrizes Anti-AI-Slop aplicadas às 4 visões**: eliminar kickers/eyebrows acima de títulos, badges/chips decorativos não interativos, numerações artificiais (`01`, `02`), cartões aninhados desnecessários e marcadores `"LIVE"` decorativos — mantendo clareza absoluta para usuários com baixa fluência digital e acessibilidade sênior;
4. **Identidade visual `QFlow` e movimento**: definir marca/logotipo e regras de animação (`140ms–240ms`, `prefers-reduced-motion`).

## Answer

Reconciliação visual, calibração WCAG 2.1 AAA e diretrizes Anti-AI-Slop fechadas em consenso com o usuário:

### 1. Fundação de superfícies e polaridade travada por função
- **Sistema unificado**: aposentados 100% dos artefatos legados de WhatsApp CRM do [.stitch/DESIGN.md](../../../.stitch/DESIGN.md) (balões mint, post-it amarelo, Kanban, mascote `#d8f852`), unificando as telas sob **Claro Editorial/Assistivo** (`#eef0f3` canvas, `#ffffff` cartões, `#111318` tinta, bordas `#e6e8ee`/`#d5d9e2` no Admin e `#cbd5e1` no Totem/Mesa) e **Escuro Sóbrio** (`#09090b` canvas, `#18181b` cartões, `#27272a` bordas, `#f5f6f8` tinta, `#a1a7b3` secundário).
- **Polaridade por papel operacional**:
  - **Totem / Celular do Paciente** e **Painel da Mesa**: travados em **Modo Claro Assistivo (WCAG AAA)** (evita espelho/marcas de dedo sob luz fria forte e impede confusão entre turnos de recepcionistas).
  - **NOC Gerencial**: travado em **Modo Escuro Sóbrio**.
  - **TV de Salão**: **Modo Escuro Sóbrio** por padrão, com opção local de **Modo Claro** para salas de espera ensolaradas com reflexo direto em vidro.
  - **Dashboard Admin**: **Modo Claro Editorial** por padrão, com toggle opcional para **Modo Escuro**.

### 2. Paleta operacional calibrada WCAG AAA (`>= 7:1`), 8 swatches curados e anatomia do Totem/Mesa
- **Botões táteis do Painel da Mesa** (`min-h: 76px`, `rounded-2xl` / `16px`, borda inferior tátil `4px`, ícones Lucide `32px`):
  - **Chamar próxima pessoa** (Emerald): `#065F46` com tinta `#FFFFFF` (`7.68:1` AAA), borda inferior `#022C22`.
  - **Chamar de novo** (Cobalt): `#1E40AF` com tinta `#FFFFFF` (`8.72:1` AAA), borda inferior `#172554`.
  - **Pular esta senha** (Amber): `#F59E0B` com tinta `#111318` (`8.65:1` AAA), borda inferior `#B45309`.
  - **Chamar senha específica** (Violet): `#6D28D9` com tinta `#FFFFFF` (`7.10:1` AAA), borda inferior `#4C1D95`.
  - **Concluir e encaminhar** (Multi-Etapa): **Charcoal Ink `#111318`** com tinta `#FFFFFF` (`18.58:1` AAA), borda inferior `#000000` e ícone `ArrowRight`.
- **CTAs e texto secundário**: **Charcoal Ink (`#111318`)** mantido como CTA primário do Admin (`18.58:1`); cinza mínimo para texto legível elevado para **`#525866`** (`7.13:1` no branco / `6.24:1` no `#eef0f3`), proibindo `#868C98` (`3.38:1`), `#059669`/branco (`3.77:1`) e `#D97706`/branco (`3.19:1`).
- **Botões do Totem (`min-h: 84px`, `rounded-2xl`)**: cartões brancos `#FFFFFF` com texto `#111318` (`18.58:1`), borda `#CBD5E1`, borda inferior tátil `4px`, **faixa lateral esquerda `8px`** na cor da **Fila** + ícone Lucide `32px` + prefixo em `JetBrains Mono` (seguro para catarata e daltonismo).
- **8 swatches curados AAA em `+ Nova Fila`** (proibido `<input type="color">` livre): `Crimson` (`#991B1B` / `#FCA5A5`), `Cobalt` (`#1E40AF` / `#93C5FD`), `Emerald` (`#065F46` / `#34D399`), `Teal` (`#115E59` / `#2DD4BF`), `Amber` (`#F59E0B`), `Violet` (`#6D28D9` / `#C4B5FD`), `Rose` (`#9F1239` / `#FDA4AF`) e `Slate` (`#334155` / `#CBD5E1`).
- **Alerta `"Chegou a sua vez"` (Celular)**: `#ECFDF5` com moldura estática `#065F46`, texto/Mesa em `#111318` (`17.64:1`) e código em `#065F46` (`7.29:1`).

### 3. Disciplina tipográfica (2 famílias) e `Fonte Extra Grande` com independência local
- **2 famílias exclusivas**: **`Plus Jakarta Sans`** para toda a UI, KPIs, gráficos e cronômetros com `font-variant-numeric: tabular-nums`; **`JetBrains Mono`** estritamente para códigos de **Senha** (`E-012`, `P-042`), PINs de 4 dígitos, códigos de pareamento e trechos técnicos (aposentando `IBM Plex Mono`).
- **Escala estrita**: no máximo **3 degraus de corpo** (`18px`, `15px`, `13.5px` — com 4º degrau `13px` restrito a tabelas densas de Admin/NOC; display `<h1>`, senhas gigantes e wordmark isentos) e **piso rígido >= `13px`** (`0.8125rem`).
- **`Fonte Extra Grande` (`[data-text-scale="xl"]`)**: acréscimo de `+20%` a `+25%` via `clamp()` seguro com crescimento proporcional de alvos de toque, atuando **apenas** em **Totem**, **Celular** e **Painel da Mesa** (preservando TV, NOC e Admin). O Admin define o padrão da **Unidade** para o **Totem**, enquanto paciente (no Totem/Celular) e cada **Atendente** (individualmente na sua **Mesa**) mantêm controle local independente.

### 4. Regras Anti-AI-Slop e ergonomia cognitiva
- **Sentence case** em UI, tabelas e botões do **Totem**/**Mesa** (caixa alta restrita a códigos/siglas curtos: `P-042`, `SLA`, `TMA`, `TV`, `NOC`).
- **100% Lucide Icons** substituindo emojis (`👵`, `♿`, `🖥️`); **zero** kickers/eyebrows acima de `<h1>`/`<h2>`; **zero** numeração decorativa (`01`, `02`, `1.`); **zero** cartões aninhados; **zero** chips/badges decorativos não interativos (evitando cliques falsos por baixa fluência digital); controles segmentados conectados no lugar de muros de botões; e indicador de sincronização discreto/estático destacando apenas eventos reais (*Modo demonstração local*, *Reconectando*, *Offline*).

### 5. Identidade visual `QFlow`, movimento CSS nativo e trava fotossensível `<= 3Hz`
- Símbolo SVG geométrico minimalista + wordmark **`QFlow`** (`Plus Jakarta Sans` `700`/`800`, `-0.03em`), sem subtítulo em caixa alta ao lado da marca.
- Transições nativas CSS/Tailwind em **`140ms–240ms`** (`cubic-bezier(0.22, 1, 0.36, 1)`) em `transform`, `opacity` e `clip-path` (nunca `transition-all` nem `ease-in`), dispensando `framer-motion` para preservar RAM/CPU em Smart TVs e mini-PCs.
- Proibição de loops ociosos e piscadas `> 3Hz` (WCAG 2.3.1), com suporte integral a `@media (prefers-reduced-motion: reduce)` e toggle `[data-reduced-motion="true"]`.

### 6. Artefatos atualizados e criados
- [.stitch/DESIGN.md](../../../.stitch/DESIGN.md)
- [ADR 0003 — Sistema visual assistivo WCAG AAA, polaridade travada por função e disciplina Anti-AI-Slop](../../../docs/adr/0003-assistive-wcag-aaa-visual-system-and-polarity-lock.md)
