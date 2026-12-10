# 01: Monorepo pnpm, Motor de Domínio e Contratos Base

**Fase:** Fase 1 — Monorepo + `packages/contracts` + `packages/domain` (`fast-check`)

**What to build:** Estruturar o monorepo `pnpm` com os pacotes compartilhados de núcleo puro (`packages/domain`) e contratos tipados (`packages/contracts`), implementando toda a lógica de atendimento presencial do QFlow (máquina de 5 estados em `1..N` **Passagens** por **Senha**, **SWRR** compartilhado sem dívida + balde de urgência **SLA** com precedência legal, **Templates de Nicho**, cálculo de `data_operacional`/virada, validação de PIN, sanitização CSV e schemas Zod REST/SSE em `snake_case`) coberta por suíte unitária e *property-based* (`Vitest` + `fast-check`), conforme [spec.md](../../qflow/spec.md), [GLOSSARY.md](../../../GLOSSARY.md), [ADR 0001](../../../docs/adr/0001-agnostic-five-state-engine-passagens-and-niche-templates.md) e [ADR 0002](../../../docs/adr/0002-unit-scoped-swrr-and-legal-sla-urgency-bucket.md).

**Pacotes / Arquivos afetados:**
- `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`
- `packages/domain/package.json`, `packages/domain/src/**`, `packages/domain/test/**`
- `packages/contracts/package.json`, `packages/contracts/src/**`, `packages/contracts/test/**`

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

## Escopo Técnico

- [ ] Monorepo `pnpm` configurado com workspaces, TypeScript estrito, `Vitest` e scripts raiz de build/typecheck/test.
- [ ] Máquina de 5 estados (`esperando`, `em_atendimento`, `concluida`, `pulada`, `expirada`) aplicada a `1..N` **Passagens** por **Senha**, incluindo conclusão implícita, `pular`, `reinserir` (fim da fila com **SLA** reiniciado), `encaminhar` (bloqueando apenas retorno imediato para o mesmo **Destino** ativo) e `reencaminhar` (somente enquanto `esperando`, preservando `entrada_em`).
- [ ] Motor `chamarProximo` implementando balde de urgência **SLA** com precedência legal (`peso_herdado` → excesso de **SLA** → FIFO) + **SWRR** compartilhado por escopo (**Unidade** na Etapa 1 / **Destino** nas Etapas 2+) sem acúmulo de dívida para filas vazias ou fora do filtro da **Mesa**, além do cálculo de projeção `pessoas_a_frente` para `/s/:token` e coluna `"Próximos na fila"`.
- [ ] Validações de domínio para proteção das **Filas** obrigatórias `E`/`P` (`peso(E) >= peso(P) >= 1`), imutabilidade do prefixo, catálogo de 8 swatches curados AAA, rejeição de PINs triviais (`0000`–`9999` repetidos, `1234`, `4321`, etc.), cálculo de `data_operacional` por `timezone` + `hora_virada_expediente`, definições dos 3 **Templates de Nicho** (`saude`, `varejo`, `direto`) e sanitizador anti-CSV-injection (`'` antes de `=`, `+`, `-`, `@`).
- [ ] Pacote `packages/contracts` expondo todos os schemas Zod em `snake_case` canônico para envelopes REST (`server_now`, catálogo completo de códigos de erro), eventos dos 5 streams SSE e interface `QueueTransport` separada de `DemoTransportControls`.

## Critérios de Aceite (Verificáveis por Teste Automatizado)

- [ ] `pnpm --filter @qflow/domain test` e `pnpm --filter @qflow/contracts test` (`Vitest` + `fast-check`) executam com 100% de aprovação validando:
  - Todas as transições válidas e rejeições inválidas da máquina de 5 estados em `1..N` **Passagens**;
  - Invariante de precedência legal (`peso(E) >= peso(P) >= 1`) e ausência de dívida no **SWRR** sob 1.000+ sequências aleatórias (`fast-check`);
  - Cálculo exato de `data_operacional` na virada com diferentes `timezone` + `hora_virada_expediente`, rejeição de PINs triviais e neutralização de payloads CSV começando por `=`, `+`, `-`, `@`;
  - Round-trip `parse`/`safeParse` de todos os schemas Zod de REST, SSE e erros em `packages/contracts`, além de `pnpm typecheck` sem erros.
