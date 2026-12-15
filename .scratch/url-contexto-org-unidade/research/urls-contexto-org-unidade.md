# Pesquisa: Identificação de Organização e Unidade nas URLs, Isolamento de Sessão e Diagnóstico da TV de Salão — QFlow

> Escopo: Pesquisa baseada em fontes primárias (RFCs IETF, OWASP, Microsoft Azure Architecture Center, PostgreSQL, MDN, Auth0, React Router, HHS/HIPAA e LGPD) combinada com auditoria direta do código-fonte do **QFlow** (`Fastify` + `React Router` + `PostgreSQL 16 RLS`, implantação Docker *self-hosted* em nuvem ou *on-premise*).

---

## 1. Resumo Executivo e Recomendação

1. **Estratégia canônica de URLs hierárquicas prefixadas**:
   - Adotar **`/o/:orgSlug/u/:unitSlug/<superficie>`** para as superfícies escopadas por **Unidade** (`totem`, `mesa`, `tv`, `noc`, `admin` e acompanhamento no celular `/o/:orgSlug/u/:unitSlug`) e **`/o/:orgSlug/org`** para a gestão multi-unidade da **Organização**.
   - Por que prefixada (`/o/.../u/...`) em vez de caminhos nus (`/:orgSlug/:unitSlug/...`) ou subdomínios (`<org>.host`): elimina dependência de DNS *wildcard* e certificados TLS dinâmicos em implantações Docker *on-premise* (IPs internos ou domínio único hospitalar), preserva a semântica hierárquica da RFC 3986 e garante colisão zero com rotas de plataforma (`/api`, `/assets`, `/login`, `/parear`, `/platform`, `/demo`, `/s`, `/u`, `/convites`, `/healthz`, `/readyz`, `/metrics`) sem precisar manter listas frágeis de slugs reservados.
2. **Unicidade composta `UNIQUE (organizacao_id, slug)` em `unidades`**:
   - Substituir a constraint global `unidades.slug UNIQUE` por **`UNIQUE (organizacao_id, slug)`** (`uq_unidades_organizacao_slug`), mantendo `organizacoes.slug UNIQUE` globalmente.
   - Resolve colisões naturais entre clientes diferentes (ex.: duas clínicas distintas usando `matriz` ou `centro`) e fecha o canal lateral (*covert channel*) documentado no PostgreSQL 16, em que constraints `UNIQUE` globais ignoram políticas RLS e revelam existência de slugs de outra **Organização** via erro `23505`.
3. **Isolamento *fail-closed*, fim dos fallbacks silenciosos e estreitamento de cookie**:
   - Tratar slugs na URL estritamente como **intenção de roteamento (seletores)**, nunca como prova de autorização (OWASP A01 / Multi-Tenant Security Cheat Sheet).
   - Eliminar todos os fallbacks silenciosos nas rotas (`tvDevice?.unidade_id ?? selectedUnidadeId ?? unidades[0]?.id`). Quando credenciais e URL divergirem, exibir tela explícita *fail-closed* de divergência de contexto.
   - Estreitar `DEVICE_COOKIE_PATH` de `'/'` para **`'/api/v1'`** (mantendo limpeza compatível de `'/'` e `'/api/v1'` na revogação/migração) para não transmitir o segredo de **Dispositivo Pareado** em HTML/assets estáticos, sabendo que `Path` de cookie não é fronteira de segurança (RFC 6265 §8.5).
4. **Pareamento neutro em `/parear` + redirecionamento canônico automático**:
   - Manter **`/parear` global e neutro** (padrão RFC 8628 para Smart TVs e totens sem teclado, sem enumeração pré-auth de **Organizações**/**Unidades**).
   - Após a confirmação administrativa na **Unidade**, redirecionar o **Dispositivo Pareado** automaticamente para a sua URL canônica **`/o/:orgSlug/u/:unitSlug/<superficie>`** (`replace: true`).
5. **Visibilidade discreta de contexto na tela**:
   - Exibir **`Organização · Unidade`** de forma discreta no cabeçalho da **TV de Salão**, **Totem**, **Painel da Mesa** e **NOC Gerencial** (além de indicador do escopo de **Etapa**/**Destino** quando a TV possuir filtro em `dispositivo_escopos`), respeitando o princípio da necessidade (LGPD Art. 6º, III) e *Minimum Necessary* (HIPAA FAQ #2070).

---

## 2. Diagnóstico do Caso Real no Código Atual (TV de Salão sem Senhas)

A auditoria do código-fonte atual comprova que a dúvida real — *"a **TV de Salão** não apresenta as **Senhas** e não dá para saber se é bug ou se estou na **Unidade** e **Organização** errada"* — decorre de **quatro falhas reais combinadas** na arquitetura atual de rotas, resolução de sessão e UI:

1. **URLs nuas na aba "Dispositivos e unidade" vs. `?unidade=<uuid>` opaco no acesso rápido**:
   - Em `apps/web/src/features/admin/DispositivosUnidadeTab.tsx` (linhas 406–440), `surfaceUrls` gera `/totem`, `/mesa`, `/tv`, `/noc` e `/parear` sem nenhuma identificação de **Organização** ou **Unidade** (apenas `Acompanhamento no celular` usa `/u/${unidade.slug}`).
   - Na barra de acesso rápido de `apps/web/src/features/admin/AdminView.tsx` (linhas 363–416), os links passam `?unidade=<uuid>` opaco (sem `Organização`, difícil de conferir visualmente) e `/parear` continua nu.
   - Ao abrir `/tv` diretamente em outra aba (ou copiar a URL da aba *Dispositivos e unidade*), `selectedUnidadeId` no `useAuthStore` (`apps/web/src/stores/auth-store.ts`) vive apenas em memória, inicia como `null` na nova aba e cai silenciosamente em `unidades[0]?.id` (a primeira **Unidade** alfabeticamente).

2. **Sequestro por Dispositivo Pareado anterior e inversão de precedência entre Frontend e Backend**:
   - `useAuthStore` (`apps/web/src/stores/auth-store.ts`, linha 66) hidrata `dispositivo` a partir de `localStorage` (`qflow-device-meta-v1`), e `TvRoute` (`apps/web/src/routes/tv.tsx`, linhas 52–55 e 78–85) — assim como `TotemRoute` (`apps/web/src/routes/totem.tsx`, linhas 48–51 e 74–81) — tenta `renovarSessaoDispositivo()` (`POST /api/v1/dispositivos/sessao/refresh` via cookie `qflow_device` escopado em `Path=/`) **antes** da sessão humana e aplica:
     ```ts
     const unidadeId = tvDevice?.unidade_id ?? humanUnidadeId;
     ```
   - Consequência: se o mesmo navegador já foi pareado antes como TV de uma **Unidade A** (ou até de outra **Organização**), abrir `/tv` ou até `/tv?unidade=<Unidade B>` **sequestra silenciosamente a tela para a Unidade A**!
   - Pior: no backend (`apps/api/src/security/auth-guard.ts`, linhas 316–354), `authenticateUnitActor()` checa **`Authorization: Bearer`** (sessão humana) **antes** de `qflow_device`, gerando *split-brain* quando ambos existem no mesmo navegador.

3. **Fallback silencioso para `unidades[0]` em `?unidade=` inválido ou de outra Organização**:
   - Em `tv.tsx` (linhas 40–44), `totem.tsx` (linhas 36–40), `mesa.tsx` (linhas 37–42) e `noc.tsx` (linhas 45–49), quando `?unidade=<uuid>` não pertence à lista `unidades` da sessão atual, `matchedRequestedUnidadeId` vira `null` e a rota **cai silenciosamente em `unidades[0]?.id`** em vez de falhar fechado com erro explícito.

4. **Cegueira contextual na interface e no stream da TV de Salão**:
   - `TvStreamSnapshot` (`packages/contracts/src/sse.ts`, linhas 124–134) não inclui `organizacao_nome`, `organizacao_slug`, `unidade_nome`, `unidade_slug` nem descrição do escopo do dispositivo (`dispositivo_escopos`), e o cabeçalho de `TvView` (`apps/web/src/features/tv/TvView.tsx`, linhas 372–377) exibe apenas `QFlowLogo`, `ConnectionBanner` e relógio.
   - Somado ao fato de que `/api/v1/unidades/:unidade_id/stream/tv` (`apps/api/src/routes/streams.ts`, linhas 500–650) exibe apenas **Passagens** em `('em_atendimento', 'concluida')` já chamadas e ainda filtra por `dispositivo_escopos`, o operador que vê *"Aguardando a próxima chamada"* não tem como distinguir na própria tela se há filtro de escopo ativo, se está na **Unidade**/**Organização** errada ou se existe falha de entrega de eventos.

---

## 3. Comparativo de Estratégias de URL

| Critério | A. Caminho Hierárquico Prefixado `/o/:orgSlug/u/:unitSlug/<superficie>` *(Recomendada)* | B. Caminho Hierárquico Nu `/:orgSlug/:unitSlug/<superficie>` | C. Caminho Plano de Unidade `/u/:unitSlug/<superficie>` | D. Subdomínio + Caminho `<orgSlug>.host/:unitSlug/<superficie>` | E. Query Param `/:superficie?unidade=<uuid>` *(Atual)* |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Conformidade RFC 3986** | Alta — hierarquia explícita no `path` (§3.3) | Alta — hierarquia explícita no `path` (§3.3) | Parcial — oculta o nível **Organização** | Alta — host = **Organização**, path = **Unidade** | Baixa — usa `query` (§3.4) para identidade hierárquica |
| **Implantação Docker *On-Premise* (sem DNS/TLS *wildcard*)** | **Total** — funciona em IP LAN, `localhost`, FQDN único ou nuvem | **Total** — host único | **Total** — host único | **Inviável por padrão** — exige DNS `*.domínio`, TLS *wildcard*/ACME dinâmico e preservação de `Host` | **Total** — host único |
| **Unicidade composta `(organizacao_id, slug)`** | **Nativa** — duas clínicas podem usar `/o/clinica-a/u/matriz/tv` e `/o/clinica-b/u/matriz/tv` | **Nativa** | **Impossível** — força `unidades.slug` único global (risco RLS + colisão UX) | **Nativa** | N/A (UUID opaco) |
| **Risco de colisão com rotas de sistema** | **Zero** — prefixo `/o/` isola rotas de tenant de `/login`, `/parear`, `/platform`, `/demo`, `/s`, `/api`, `/assets` | **Alto** — exige lista permanente de slugs bloqueados | Baixo (`/u/` prefixado) | Zero no path; subdomínio ainda exige blocklist (`www`, `api`) | Zero |
| **Legibilidade e conferência visual** | Alta — `Organização` e `Unidade` legíveis na barra do navegador | Muito alta (mais curta) | Média — oculta **Organização** | Alta (*white-label*) | Muito baixa — UUID opaco e facilmente perdido |
| **Isolamento de origem de cookies** | Origem compartilhada (exige validação explícita no app — §4) | Origem compartilhada | Origem compartilhada | Origem separada por **Organização** (se `Domain` for omitido) | Origem compartilhada |
| **Ergonomia React Router & Fastify SPA** | **Simples** — `<Route path="/o/:orgSlug/u/:unitSlug">` com `<Outlet />` | Frágil — `/:orgSlug` dinâmico na raiz compete com rotas estáticas | Simples | Exige ler `window.location.hostname` + proxy configurado | Lógica repetida com `useSearchParams()` |

### Análise das Fontes Primárias para URLs e Banco

- **RFC 3986 (§3.3 Path vs. §3.4 Query)**: A Seção 3.3 define o componente *path* para dados organizados de forma hierárquica que identificam o recurso, enquanto a Seção 3.4 reserva a *query* para dados não hierárquicos (filtros opcionais ou flags transitórias como `?revoked=1` ou `?mesa=<id>`).
- **Microsoft Azure Architecture Center (*Domain Name Considerations* e *Map Requests to Tenants*)**: Documenta que roteamento por subdomínio exige DNS *wildcard*, certificados *wildcard*/automatizados e preservação estrita de `Host` em proxies reversos, recomendando mapeamento por caminho de URL quando simplicidade operacional ou implantação sem *wildcard* é prioritária, com atenção a colisões entre nomes de tenant e rotas da aplicação — o que o prefixo `/o/:orgSlug/u/:unitSlug` resolve na raiz.
- **Auth0 (*Organizations*)**: Documenta o padrão de capturar `{organization}` no segmento de rota e propagar explicitamente o contexto resolvido para validação de acesso.
- **React Router (*Routing / Dynamic Segments & Nested Routes*)**: Permite centralizar a resolução de `:orgSlug` e `:unitSlug` em rotas de layout (`OrgScopeLayout` e `UnitScopeLayout`) expondo o contexto via `<Outlet />`, eliminando duplicação entre `tv.tsx`, `totem.tsx`, `mesa.tsx`, `noc.tsx` e `admin.tsx`.
- **PostgreSQL 16 (*5.8. Row Security Policies*)**: A documentação oficial alerta que **constraints `UNIQUE` e checagens de integridade referencial sempre ignoram RLS**, criando um canal lateral que revela a existência de registros de outros tenants via `23505`. Migrar `unidades` de `UNIQUE (slug)` para `UNIQUE (organizacao_id, slug)` fecha esse vazamento e permite que múltiplas **Organizações** usem slugs comuns (`matriz`, `centro`, `unidade-01`).

---

## 4. Cookies, Colisão de Sessões e Isolamento *Fail-Closed*

### 4.1 Escopo de Cookies (RFC 6265 / RFC 6265bis / MDN / OWASP)

- **RFC 6265 §8.5 e OWASP Session Management Cheat Sheet**: O atributo `Path` restringe em quais requisições o navegador anexa o cookie, mas **não constitui fronteira de segurança** entre contextos na mesma origem.
- **RFC 6265bis e MDN (`__Host-` vs. self-hosted HTTP)**: O prefixo `__Host-` exige `Secure`, ausência de `Domain` e `Path=/`. Porém, o QFlow suporta explicitamente implantação *on-premise* em HTTP local (`apps/api/src/security/tokens.ts`, linhas 46–64), onde navegadores rejeitam cookies `Secure`/`__Host-`.
- **Decisão recomendada para cookies no QFlow**:
  - Manter `Domain` omitido (*host-only*), `httpOnly: true`, `sameSite: 'lax'` e `secure: env.APP_ORIGIN.startsWith('https://')`.
  - Manter `REFRESH_COOKIE_PATH = '/api/v1/auth'`.
  - **Estreitar `DEVICE_COOKIE_PATH` de `'/'` para `'/api/v1'`** (não usar `/o/:org/u/:unit`, pois as chamadas `fetch` e SSE vão para `/api/v1/...`), evitando enviar o segredo do dispositivo em requisições de HTML/JS/CSS estáticos. Durante a transição/revogação, limpar o cookie nos dois caminhos (`'/'` e `'/api/v1'`).

### 4.2 Matriz de Resolução *Fail-Closed* para URL `/o/:orgSlug/u/:unitSlug/<superficie>`

Conforme **OWASP A01:2021 (Broken Access Control)**, **OWASP Multi-Tenant Application Security Cheat Sheet** e **OWASP Authorization Cheat Sheet**: a URL representa apenas a **intenção de roteamento**, nunca prova de permissão; toda divergência entre URL e credenciais deve **falhar fechado** (nunca exibir silenciosamente dados de outra **Unidade** ou cair em `unidades[0]`).

| Estado das Credenciais no Navegador | Corresponde ao Alvo `(:orgSlug, :unitSlug, <superficie>)`? | Comportamento Obrigatório (*Fail-Closed*) |
| :--- | :--- | :--- |
| **Apenas Dispositivo Pareado** | **Sim** (`device.orgSlug === orgSlug && device.unitSlug === unitSlug && device.tipo === surface`) | Renderiza a superfície em **modo Dispositivo Pareado** (com heartbeat ativo). |
| **Apenas Dispositivo Pareado** | **Não — Organização ou Unidade diferente** | **FAIL CLOSED — Tela de Divergência de Contexto**: informa explicitamente que o equipamento está pareado em `Organização A · Unidade X`, mas a URL solicita `Organização B · Unidade Y`, com botões: *(1) Ir para unidade pareada* (`/o/.../u/.../<superficie>`) e *(2) Parear novamente* (`/parear`). |
| **Apenas Dispositivo Pareado** | **Não — Tipo de dispositivo diferente** (ex.: `totem` tentando `/tv` ou `/noc`) | **FAIL CLOSED** — bloqueia/redireciona para a superfície canônica do tipo pareado (`/o/:pairedOrg/u/:pairedUnit/<pairedSurface>`), preservando isolamento estrito entre **TV de Salão** e **NOC Gerencial**. |
| **Apenas Sessão Humana** | **Sim** (`org.slug === orgSlug`, `unidade` pertence às `unidades` autorizadas do usuário e `usuario.papel` é permitido na superfície) | Renderiza em **modo Sessão Humana** (JWT `Bearer`, sem heartbeat de dispositivo). |
| **Apenas Sessão Humana** | **Não — Organização diferente, Unidade inexistente ou sem vínculo em `usuario_unidades`** | **FAIL CLOSED — Tela de Acesso Indisponível**: mensagem genérica (*"Unidade não encontrada ou sem permissão de acesso"* — sem vazar existência de slugs de terceiros) + link para destino autorizado (`/o/:userOrg/org`, `/o/:userOrg/u/:unit/admin` ou `/login`). Nunca faz fallback para `unidades[0]`. |
| **Sessão Mista (Humano + Dispositivo Pareado no mesmo navegador)** | **Caso 1**: Dispositivo corresponde exatamente a `(orgSlug, unitSlug, surface)` → **usa modo Dispositivo Pareado**.<br>**Caso 2**: Dispositivo pertence a *outra* Unidade/Organização/superfície, mas o **Humano tem acesso autorizado** ao alvo da URL → **usa Sessão Humana** (com `Authorization: Bearer`, impedindo o sequestro pelo cookie antigo de dispositivo!).<br>**Caso 3**: Nenhum dos dois corresponde → **FAIL CLOSED** (tela de divergência/acesso indisponível). | Garante que um administrador testando várias **Unidades** no mesmo navegador nunca fique preso a uma **TV de Salão** ou **Totem** pareado anteriormente. |
| **Sem autenticação** | Superfícies operacionais | Redireciona para `/parear` (`tv`, `totem`, `mesa`, `noc`) ou `/login?next=/o/:orgSlug/u/:unitSlug/<superficie>` (`admin`, `org`), validando `next` estritamente como caminho relativo interno para evitar *open redirect*. |
| **Rotas legadas nuas** (`/tv`, `/totem`, `/mesa`, `/noc`, `/admin`, `/org`) | Sem alvo explícito na URL | **Redirecionadores Canônicos Inteligentes**: se houver dispositivo compatível → redireciona (`replace`) para `/o/:org/:unit/<surface>`; senão se houver sessão humana com exatamente 1 Unidade (ou `selectedUnidadeId` válido em contexto único) → redireciona para `/o/:org/:unit/<surface>`; se houver múltiplas Unidades sem seleção → exibe **Seletor de Unidade** explícito antes de abrir a tela; senão → `/parear` ou `/login`. |

---

## 5. Pareamento de Dispositivos (`/parear`)

- **RFC 8628 (OAuth 2.0 Device Authorization Grant — §§3.2, 3.3, 5.1, 5.4 e 5.5)** e **Auth0 Device Authorization Flow**:
  - Dispositivos sem teclado confortável (Smart TVs, totens) devem iniciar em uma URI curta e neutra (`verification_uri` = **`/parear`**). Exigir URLs longas com slugs de **Organização** e **Unidade** em controles remotos viola a recomendação da RFC 8628 §3.3 e aumenta erros de digitação.
  - Manter `/parear` sem contexto de tenant antes da autenticação evita **enumeração não autenticada** de `orgSlug` e `unitSlug`.
  - Contra *remote phishing* (RFC 8628 §5.4), o vínculo com **Organização** e **Unidade** ocorre de forma inequívoca no painel autenticado do administrador (`/o/:orgSlug/u/:unitSlug/admin`), onde ele confirma código, tipo e apelido do equipamento.
- **Redirecionamento canônico pós-pareamento**:
  - Os endpoints `GET /api/v1/pareamento/:codigo/status` e `POST /api/v1/dispositivos/sessao/refresh` passam a retornar `organizacao_slug`, `organizacao_nome`, `unidade_slug` e `unidade_nome`.
  - Ao receber `status: 'pareado'`, `ParearRoute` redireciona (`replace: true`) diretamente para **`/o/:orgSlug/u/:unitSlug/<superficie>`**. Assim, a Smart TV/Totem/Estação fixa imediatamente o endereço completo da **Organização** e **Unidade** na barra/favoritos.

---

## 6. Visibilidade de Contexto e Privacidade (LGPD e HIPAA)

- **HIPAA Privacy Rule FAQ #2070** e **LGPD (Lei nº 13.709/2018), Art. 6º, III (Necessidade)**:
  - Nome institucional da **Organização**, nome da **Unidade** e rótulo de setor/escopo operacional são **metadados institucionais de orientação**, não dados pessoais nem dados sensíveis de saúde. Exibi-los reduz drasticamente erros operacionais entre filiais sem violar privacidade (desde que as chamadas na **TV de Salão** sigam exibindo apenas código de **Senha** e **Mesa**/**Destino** conforme `modo_privacidade_lgpd`).
- **Aplicação por superfície**:
  - **TV de Salão**: cabeçalho discreto exibindo **`Organização · Unidade`** (e um chip sutil quando a TV estiver filtrada por `dispositivo_escopos`, ex.: `Filtro: Triagem`).
  - **Totem**: cabeçalho exibindo **`Organização · Unidade`** para o público confirmar onde está retirando a **Senha**.
  - **Painel da Mesa** e **NOC Gerencial**: pílula persistente **`Organização · Unidade`** + indicador do modo de acesso (`Dispositivo: <apelido>` ou `Sessão Admin` / `Visualização`) + seletor seguro de **Unidade** (navegando para `/o/:orgSlug/u/:otherUnitSlug/<superficie>`) para admins multi-unidade.
  - **Acompanhamento no celular (`/o/:orgSlug/u/:unitSlug` e `/s/:token`)**: além de `unidade_nome` (já retornado em `apps/api/src/routes/publico.ts`), retornar e exibir `organizacao_nome`.

---

## 7. Fontes Primárias Citadas

1. **IETF RFC 3986** — *Uniform Resource Identifier (URI): Generic Syntax* (Sections 3.3 Path, 3.4 Query): https://www.rfc-editor.org/rfc/rfc3986
2. **IETF RFC 6265** — *HTTP State Management Mechanism* (Sections 5.1.4, 5.3, 5.4, 8.2, 8.5, 8.6): https://datatracker.ietf.org/doc/html/rfc6265
3. **IETF HTTPBIS `rfc6265bis`** — *Cookies: HTTP State Management Mechanism*: https://datatracker.ietf.org/doc/html/draft-ietf-httpbis-rfc6265bis
4. **IETF RFC 8628** — *OAuth 2.0 Device Authorization Grant* (Sections 3.2, 3.3, 5.1, 5.4, 5.5): https://www.rfc-editor.org/rfc/rfc8628
5. **Microsoft Azure Architecture Center** — *Domain Name Considerations in Multitenant Solutions*: https://learn.microsoft.com/en-us/azure/architecture/guide/multitenant/considerations/domain-names
6. **Microsoft Azure Architecture Center** — *Map Requests to Tenants in a Multitenant Solution*: https://learn.microsoft.com/en-us/azure/architecture/guide/multitenant/considerations/map-requests
7. **OWASP Top 10** — *A01:2021 – Broken Access Control*: https://owasp.org/Top10/A01_2021-Broken_Access_Control/
8. **OWASP Cheat Sheet Series** — *Multi-Tenant Application Security Cheat Sheet*: https://cheatsheetseries.owasp.org/cheatsheets/Multi_Tenant_Security_Cheat_Sheet.html
9. **OWASP Cheat Sheet Series** — *Session Management Cheat Sheet*: https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html
10. **OWASP Cheat Sheet Series** — *Authorization Cheat Sheet*: https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html
11. **MDN Web Docs** — *Using HTTP Cookies*: https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Cookies
12. **MDN Web Docs** — *Set-Cookie HTTP Header*: https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie
13. **PostgreSQL 16 Documentation** — *5.8. Row Security Policies*: https://www.postgresql.org/docs/16/ddl-rowsecurity.html
14. **Auth0 Documentation** — *Organizations*: https://auth0.com/docs/manage-users/organizations
15. **Auth0 Documentation** — *Device Authorization Flow*: https://auth0.com/docs/get-started/authentication-and-authorization-flow/device-authorization-flow
16. **React Router Official Documentation** — *Routing (Declarative / Dynamic Segments & Nested Routes)*: https://reactrouter.com/start/declarative/routing
17. **U.S. HHS (HIPAA Privacy Rule)** — *FAQ #2070: May physicians use patient sign-in sheets or call out names in waiting rooms?*: https://www.hhs.gov/hipaa/for-professionals/faq/2070/may-physicians-use-patient-sign-in-sheets-or-call-out-names.html
18. **Brasil — LGPD (Lei nº 13.709/2018)** — *Art. 6º, III (Princípio da Necessidade)*: https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709.htm
