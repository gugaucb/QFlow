# URLs Canônicas por Organização e Unidade, Isolamento de Contexto Fail-Closed e Visibilidade Operacional

Status: ready-for-agent

> **Referências canônicas do domínio e arquitetura:**
> - Vocabulário canônico obrigatório: [GLOSSARY.md](../../GLOSSARY.md)
> - Decisões arquiteturais: [ADR 0003](../../docs/adr/0003-assistive-wcag-aaa-visual-system-and-polarity-lock.md), [ADR 0004](../../docs/adr/0004-self-hosted-node-postgres-sse-and-device-pairing.md)
> - Pesquisa técnica e diagnóstico: [Pesquisa de Arquitetura de URLs e Isolamento de Sessão](./research/urls-contexto-org-unidade.md)

---

## Problem Statement

As rotas operacionais do QFlow — **Totem**, **Painel da Mesa**, **TV de Salão**, **NOC Gerencial**, **Painel Administrativo** e **Parear dispositivo** — utilizam URLs genéricas e sem contexto (`/totem`, `/mesa`, `/tv`, `/noc`, `/admin`, `/parear`), diferentemente do acompanhamento no celular (`/u/<slug>`), que já carrega a identificação da **Unidade** no endereço. Além disso, nenhuma dessas rotas identifica a **Organização** na URL.

Na prática operacional, especialmente em ambientes com múltiplas **Organizações** ou múltiplas **Unidades**, isso gera quatro problemas graves:

1. **Impossibilidade de conferir o contexto na URL e na tela**: ao copiar ou abrir a URL de uma **TV de Salão** ou **Totem**, não é possível saber pela barra de endereços — nem pela própria tela da **TV de Salão** — a qual **Organização** e **Unidade** o painel pertence. Quando a **TV de Salão** não exibe **Senhas**, quem opera não consegue distinguir se existe um defeito, se há um filtro de **Etapa** ou **Destino** ativo no **Dispositivo Pareado**, ou se está visualizando a **Organização** ou **Unidade** errada.
2. **Sequestro silencioso por Dispositivo Pareado anterior**: quando um navegador já possui um vínculo anterior de **Dispositivo Pareado** (cookie e metadados locais), abrir rotas genéricas como `/tv` ou `/totem` — mesmo com parâmetro de query de outra **Unidade** — faz a interface dar preferência silenciosa ao dispositivo antigo, exibindo dados de outra **Unidade** ou **Organização** sem qualquer aviso.
3. **Fallbacks silenciosos entre Unidades**: ao abrir uma superfície em nova aba (sem estado em memória de **Unidade** selecionada) ou informar uma **Unidade** inválida ou não autorizada na query string, a aplicação cai silenciosamente na primeira **Unidade** da lista em vez de falhar fechado.
4. **Colisão de slugs entre Organizações e canal lateral de RLS**: exigir que o `slug` da **Unidade** seja único globalmente impede que duas **Organizações** distintas utilizem identificadores naturais como `matriz` ou `centro` e cria um canal lateral no banco de dados ao expor conflitos de unicidade entre **Organizações**.

---

## Solution

Adotar um modelo unificado de **URLs canônicas hierárquicas prefixadas** com **Organização** e **Unidade**, combinado com resolução de sessão *fail-closed*, unicidade composta no banco de dados e identificação visual discreta nas superfícies:

- **URLs canônicas para todas as superfícies da Unidade**: `/o/:orgSlug/u/:unitSlug/totem`, `/o/:orgSlug/u/:unitSlug/mesa`, `/o/:orgSlug/u/:unitSlug/tv`, `/o/:orgSlug/u/:unitSlug/noc`, `/o/:orgSlug/u/:unitSlug/admin` e acompanhamento público no celular `/o/:orgSlug/u/:unitSlug`.
- **URL canônica para gestão da Organização**: `/o/:orgSlug/org`.
- **Pareamento neutro com redirecionamento canônico automático**: `/parear` permanece global e neutro (sem exigir digitação de slugs em Smart TVs ou **Totens** e sem expor nomes de **Organizações**/**Unidades** antes da autenticação). Assim que o administrador confirma o vínculo na **Unidade**, o **Dispositivo Pareado** é redirecionado automaticamente para sua URL canônica `/o/:orgSlug/u/:unitSlug/<superficie>`.
- **Rotas legadas nuas como redirecionadores inteligentes**: `/tv`, `/totem`, `/mesa`, `/noc`, `/admin` e `/org` deixam de renderizar superfícies diretamente com fallbacks silenciosos e passam a redirecionar para a URL canônica correspondente ou exibir um seletor explícito de **Unidade** quando houver múltiplas opções.
- **Resolução determinística e *fail-closed* para sessões mistas**: a URL expressa apenas a intenção de roteamento e nunca substitui a autorização. Divergências entre URL solicitada e credenciais (de **Dispositivo Pareado** ou sessão humana) exibem tela explícita de divergência ou acesso indisponível; no mesmo navegador com sessão humana autorizada e cookie de dispositivo de outra **Unidade**, a sessão humana tem precedência para a URL solicitada sem sequestro pelo cookie antigo.
- **Unicidade composta por Organização**: `unidades.slug` passa a ser único por `(organizacao_id, slug)`, mantendo `/u/:slug` como alias retrocompatível apenas quando o `slug` corresponder inequivocamente a uma única **Unidade** ativa.
- **Identificação visual discreta e conforme à LGPD**: **TV de Salão**, **Totem**, **Painel da Mesa**, **NOC Gerencial** e acompanhamento no celular passam a exibir `Organização · Unidade` de forma clara e discreta, além de um indicador de filtro ativo quando a **TV de Salão** possuir escopo por **Etapa** ou **Destino**.

---

## User Stories

### Administrador da Organização e da Unidade

1. Como administrador, quero copiar ou abrir diretamente a URL canônica `/o/:orgSlug/u/:unitSlug/tv` a partir do **Painel Administrativo**, para ter certeza pela própria URL de qual **Organização** e **Unidade** estou abrindo na **TV de Salão**.
2. Como administrador, quero que os links de acesso rápido da barra do **Painel Administrativo** e da seção de acessos e URLs da **Unidade** usem todos o mesmo padrão canônico `/o/:orgSlug/u/:unitSlug/<superficie>`, para eliminar URLs genéricas e parâmetros opacos com UUID.
3. Como administrador de uma **Organização**, quero acessar o painel consolidado em `/o/:orgSlug/org` e alternar entre **Unidades** navegando para a URL canônica da **Unidade** escolhida, para manter bookmarks e abas diferentes apontando para **Unidades** distintas sem interferência entre elas.
4. Como administrador criando uma nova **Unidade**, quero poder escolher slugs naturais como `matriz` ou `centro` mesmo que outra **Organização** na mesma instância já os utilize, para que os endereços públicos e operacionais reflitam os nomes reais da minha rede.
5. Como administrador abrindo a **TV de Salão** de uma **Unidade B** no mesmo navegador onde já testei ou pareei um dispositivo da **Unidade A**, quero que a rota `/o/:orgSlug/u/:unitB/tv` use minha sessão administrativa autorizada em vez de ser sequestrada pelo cookie do dispositivo antigo, para conseguir validar a **TV de Salão** correta sem limpar cookies.
6. Como administrador tentando abrir uma **Unidade** à qual não tenho vínculo ou pertencente a outra **Organização**, quero ver uma tela explícita de acesso indisponível sem vazamento de dados de terceiros, para nunca confundir uma falha de permissão com a exibição silenciosa de outra **Unidade**.
7. Como administrador gerenciando convites e acessos em `/login?next=...`, quero ser redirecionado de volta à URL canônica solicitada apenas quando o destino for interno e válido, para retomar o fluxo com segurança sem risco de redirecionamento aberto.

### Operador e Atendente de Mesa

8. Como **Atendente**, quero abrir o **Painel da Mesa** em `/o/:orgSlug/u/:unitSlug/mesa` (com suporte opcional a `?mesa=<id>`), para confirmar visualmente na URL e no cabeçalho em qual **Organização** e **Unidade** estou atendendo.
9. Como **Atendente** em uma estação compartilhada pareada, quero ver claramente no cabeçalho o nome da **Organização**, da **Unidade** e o modo de acesso ativo (estação pareada ou conta individual), para evitar operar em posto ou unidade equivocada.
10. Como **Atendente** com acesso a mais de uma **Unidade**, quero que acessar `/mesa` sem contexto me apresente um seletor explícito de **Unidade** (ou redirecione quando houver apenas uma), para não cair por engano na primeira **Unidade** da lista alfabética.

### Equipe de Implantação e Dispositivo Pareado

11. Como técnico de implantação configurando uma Smart TV ou **Totem**, quero continuar acessando a URL curta e neutra `/parear` sem precisar digitar slugs longos no controle remoto, para gerar o código de pareamento com zero fricção.
12. Como técnico de implantação, quero que, imediatamente após o administrador confirmar o vínculo na **Unidade**, o equipamento em `/parear` seja redirecionado automaticamente para `/o/:orgSlug/u/:unitSlug/<superficie>`, para que a barra de endereços e os favoritos do equipamento fiquem vinculados à **Organização** e **Unidade** corretas.
13. Como responsável pela recepção olhando para a **TV de Salão**, quero enxergar discretamente no cabeçalho o nome da **Organização** e da **Unidade**, para confirmar em segundos se a tela está conectada ao local certo.
14. Como responsável pela recepção olhando para uma **TV de Salão** vazia (sem **Senhas** exibidas) que possui filtro de escopo configurado, quero ver um indicador discreto informando que a TV está filtrando por escopo específico (respeitando o modo de privacidade LGPD), para saber que a ausência de chamadas de outras áreas é comportamento esperado e não um defeito.
15. Como operador tentando abrir `/o/:orgSlug/u/:unitB/tv` em um equipamento cujo navegador está pareado como **TV de Salão** da **Unidade A** (sem sessão humana), quero ver uma tela clara de divergência de contexto com opções para ir à **Unidade** pareada ou parear novamente, para nunca exibir chamadas de uma **Unidade** sob a URL de outra.
16. Como operador abrindo uma superfície incompatível com o tipo do **Dispositivo Pareado** (por exemplo, um **Totem** tentando acessar `/noc` ou `/tv`), quero ser bloqueado ou redirecionado exclusivamente para a superfície canônica do tipo pareado, para preservar o isolamento estrito entre telas públicas e painéis privados.
17. Como técnico realizando manutenção ou reiniciando uma tela pareada pelo bookmark `/o/:orgSlug/u/:unitSlug/tv`, quero que o refresh da sessão do dispositivo valide que o vínculo pertence àquela **Organização** e **Unidade** e mantenha o heartbeat operacional normalmente.
18. Como administrador que revoga um **Dispositivo Pareado**, quero que o equipamento encerre a conexão em tempo real, limpe o cookie de dispositivo e retorne para `/parear?revoked=1` com aviso claro de revogação.

### Pessoa Atendida (Totem e Celular)

19. Como pessoa chegando à recepção para retirar uma **Senha**, quero ver o nome da **Organização** e da **Unidade** no cabeçalho do **Totem**, para confirmar que estou me identificando no local correto antes de tocar em uma **Fila**.
20. Como pessoa atendida que recebeu comprovante impresso ou viu a instrução na tela de confirmação do **Totem**, quero visualizar a URL curta escopada `/o/:orgSlug/u/:unitSlug` junto ao QR Code `/s/<token>`, para conseguir consultar minha **Senha** manualmente pelo código e verificador mesmo em **Organizações** que possuam múltiplas **Unidades** com slugs parecidos.
21. Como pessoa atendida acompanhando minha **Senha** no celular via `/s/<token>` ou `/o/:orgSlug/u/:unitSlug`, quero visualizar o nome da **Organização** além do nome da **Unidade**, para identificar com clareza a instituição responsável pelo atendimento sem expor dados pessoais.
22. Como pessoa atendida usando um link antigo ou impresso anteriormente no formato `/u/:slug`, quero continuar conseguindo consultar minha **Senha** quando o `slug` identificar uma única **Unidade** ativa na plataforma, sem que a consulta adivinhe ou misture dados caso haja ambiguidade entre **Organizações**.

### Segurança e Isolamento Multi-Tenant

23. Como responsável pela segurança da plataforma, quero que o cookie do **Dispositivo Pareado** seja restringido ao caminho da API em vez da raiz do domínio, para que o segredo do dispositivo não seja trafegado em requisições de páginas HTML ou arquivos estáticos.
24. Como responsável pela segurança da plataforma, quero que a constraint de unicidade de `unidades.slug` seja escopada por `organizacao_id`, para impedir que erros de chave duplicada vazem a existência de slugs de outras **Organizações** através da fronteira de Row-Level Security.

---

## Implementation Decisions

### 1. Taxonomia Canônica de Rotas e Layout Centralizado

A aplicação web adotará roteamento hierárquico prefixado sob `/o/:orgSlug` e `/o/:orgSlug/u/:unitSlug`, mantendo rotas globais de sistema e redirecionadores para caminhos legados:

| Padrão de URL | Finalidade | Regra de Acesso e Comportamento |
| :--- | :--- | :--- |
| `/o/:orgSlug/org` | Gestão multi-unidade da **Organização** | Exige sessão humana com papel compatível e correspondência exata de `:orgSlug`. |
| `/o/:orgSlug/u/:unitSlug` | Acompanhamento público no celular (código + verificador) | Pública; consulta escopada exatamente por `(:orgSlug, :unitSlug)`. |
| `/o/:orgSlug/u/:unitSlug/totem` | **Totem** de retirada de **Senhas** | **Dispositivo Pareado** (`totem`) daquela **Unidade** ou sessão admin autorizada. |
| `/o/:orgSlug/u/:unitSlug/mesa` | **Painel da Mesa** (aceita `?mesa=<id>`) | **Dispositivo Pareado** (`station`) daquela **Unidade** ou sessão humana autorizada. |
| `/o/:orgSlug/u/:unitSlug/tv` | **TV de Salão** isolada | **Dispositivo Pareado** (`tv`) daquela **Unidade** ou sessão admin autorizada. Sem links para NOC. |
| `/o/:orgSlug/u/:unitSlug/noc` | **NOC Gerencial** | **Dispositivo Pareado** (`noc`) daquela **Unidade** ou sessão admin autorizada. |
| `/o/:orgSlug/u/:unitSlug/admin` | Painel administrativo da **Unidade** | Apenas sessão humana administrativa autorizada para a **Organização** e **Unidade**. |
| `/parear` | Pareamento neutro de **Dispositivo Pareado** | Pública e neutra; redireciona (`replace`) para `/o/:orgSlug/u/:unitSlug/<superficie>` após confirmação. |
| `/s/:token` | Acompanhamento público direto por QR Code | Mantida global por token opaco de 256 bits. |
| `/u/:slug` | Alias legado de acompanhamento público | Mantido apenas como fallback quando `:slug` identificar uma única **Unidade** ativa de forma inequívoca. |
| `/tv`, `/totem`, `/mesa`, `/noc`, `/admin`, `/org` | Redirecionadores canônicos legados | Nunca renderizam dados com fallback silencioso para a primeira **Unidade**; resolvem para URL canônica, exibem seletor explícito quando há múltiplas **Unidades**, ou redirecionam para `/parear` / `/login`. |

**Arquitetura de layouts no roteador cliente**:
- Introduzir dois componentes de layout centralizados no roteador SPA: um layout de escopo de **Organização** (`OrgScopeLayout`) e um layout de escopo de **Unidade** (`UnitScopeLayout`).
- Toda a lógica duplicada hoje entre as rotas individuais (`totem`, `mesa`, `tv`, `noc`, `admin`) para recuperar sessão humana ou de dispositivo, verificar correspondência com `:orgSlug` e `:unitSlug`, aplicar a matriz *fail-closed* e lidar com revogação de dispositivo é consolidada no `UnitScopeLayout`, que repassa o contexto resolvido (metadados de **Organização**, **Unidade**, modo de ator ativo e eventual **Dispositivo Pareado**) às rotas filhas via contexto de outlet.
- O parâmetro `?next=` em `/login` deve ser validado estritamente como caminho relativo interno da mesma origem (iniciando com `/` e não `//`, sem esquema externo), prevenindo vulnerabilidades de redirecionamento aberto.

### 2. Matriz de Resolução *Fail-Closed* e Sessão Mista

Os parâmetros `:orgSlug` e `:unitSlug` na URL representam exclusivamente a **intenção de roteamento** e jamais constituem prova de autorização. A resolução no `UnitScopeLayout` seguirá obrigatoriamente esta tabela:

| Estado de Credenciais no Navegador | Correspondência com `(:orgSlug, :unitSlug, superfície)` | Comportamento Obrigatório (*Fail-Closed*) |
| :--- | :--- | :--- |
| Apenas **Dispositivo Pareado** | Corresponde a `orgSlug`, `unitSlug` e tipo de dispositivo da superfície | Renderiza em modo **Dispositivo Pareado** com heartbeat ativo e autenticação por cookie de dispositivo (sem `Authorization: Bearer`). |
| Apenas **Dispositivo Pareado** | Tipo incompatível com a superfície (ex.: `totem` abrindo `/tv` ou `/noc`) | Bloqueia o acesso e oferece/redireciona exclusivamente para a rota canônica do tipo pareado daquele equipamento, preservando isolamento estrito entre **TV de Salão** e **NOC Gerencial**. |
| Apenas **Dispositivo Pareado** | Tipo compatível, porém `orgSlug` ou `unitSlug` divergente | Renderiza tela explícita de **Divergência de Contexto** informando que o equipamento está pareado em outra **Organização**/**Unidade** (com ações explícitas para ir à **Unidade** pareada ou ir para `/parear`). |
| Apenas **Sessão Humana** | `orgSlug` corresponde à **Organização** do usuário, `unitSlug` pertence às **Unidades** autorizadas e o papel é permitido na superfície | Renderiza em modo **Sessão Humana** com `Authorization: Bearer`, sem heartbeat de dispositivo. |
| Apenas **Sessão Humana** | `orgSlug` divergente, `unitSlug` inexistente, sem vínculo em `usuario_unidades` ou papel não permitido | Renderiza tela genérica *fail-closed* de **Unidade indisponível ou sem permissão**, sem confirmar se o slug pertence a outra **Organização** e sem fallback para a primeira **Unidade** da sessão. Oferece navegação segura para o destino autorizado do usuário ou `/login`. |
| **Sessão Mista** (Sessão Humana + cookie de **Dispositivo Pareado** no mesmo navegador) | 1. Dispositivo corresponde exatamente a `(:orgSlug, :unitSlug, superfície)` → usa modo **Dispositivo Pareado**.<br>2. Dispositivo é de outra **Organização**, **Unidade** ou superfície, mas a **Sessão Humana** está autorizada para o alvo → usa modo **Sessão Humana** (envia `Authorization: Bearer` e não inicia heartbeat de dispositivo).<br>3. Nenhum dos dois corresponde → *fail-closed* com tela de divergência/acesso indisponível. | Elimina o sequestro silencioso de abas administrativas por cookies de pareamento anteriores. |
| **Sem credenciais válidas** | Superfície operacional (`totem`, `mesa`, `tv`, `noc`, `admin`) | Redireciona para `/parear` (superfícies de equipamento) ou `/login?next=<caminho-canonico>` (`admin`, `org` e `mesa` sem dispositivo). |

**Prioridade de autenticação nas requisições do cliente**: quando a resolução determinar modo **Sessão Humana**, o transporte deve garantir envio do token `Bearer` (que já possui prioridade no guardião de autenticação da API sobre o cookie de dispositivo); quando determinar modo **Dispositivo Pareado**, deve omitir o cabeçalho `Authorization` para evitar conflito com sessão humana residente.

### 3. Esquema de Banco de Dados, Slugs e Funções Públicas

- **Unicidade composta de `unidades.slug`**: remover a constraint única global sobre `unidades.slug` e criar índice/constraint única composta `UNIQUE (organizacao_id, slug)` iniciando por `organizacao_id`. Isso alinha a integridade física com o isolamento Row-Level Security por `organizacao_id`, elimina o canal lateral de descoberta de slugs via erro de chave duplicada e permite slugs idênticos entre **Organizações** distintas.
- **Unicidade de `organizacoes.slug`**: permanece única globalmente em `organizacoes`.
- **Padronização e validação de slugs**: validar e normalizar em lowercase nos contratos compartilhados e na camada de API tanto `organizacoes.slug` quanto `unidades.slug` segundo o formato `^[a-z0-9]+(?:-[a-z0-9]+)*$` com comprimento entre 2 e 63 caracteres (rejeitando também segmentos inválidos ou vazios).
- **Funções `SECURITY DEFINER` de consulta pública**:
  - Adicionar função de consulta escopada por `(org_slug, unit_slug, codigo, codigo_verificador)` que junta `organizacoes`, `unidades` e `senhas` garantindo `organizacoes.status = 'ativa'`.
  - Endurecer a função legada de consulta por `slug` único da **Unidade**: contar/verificar quantas **Unidades** ativas possuem aquele `slug`; só retornar resultado quando o `slug` identificar exatamente uma **Unidade** ativa, retornando vazio (sem adivinhar entre **Organizações**) se houver ambiguidade entre múltiplas **Organizações**.
  - Enriquecer a função de consulta por `token_publico` para retornar também `organizacao_nome` e `organizacao_slug`.

### 4. Contratos de API e Streams SSE

- **Endpoint de sessão humana (`/api/v1/auth/me`)**: incluir objeto `organizacao` (`id`, `nome`, `slug`) na resposta autenticada, além de `usuario` e `unidades` (as quais já carregam `slug` e `nome`), para que o roteador cliente valide `:orgSlug` sem inferências. Para `super_admin` (`organizacao_id = null`), retornar `organizacao: null`.
- **Pareamento e renovação de dispositivo (`/api/v1/pareamento/:codigo/status` e `/api/v1/dispositivos/sessao/refresh`)**: enriquecer o DTO/contexto retornado do **Dispositivo Pareado** com `organizacao_slug`, `organizacao_nome`, `unidade_slug` e `unidade_nome` (e rótulos legíveis de escopo quando aplicável). Persistir esses metadados no armazenamento local do cliente em conjunto com os dados do dispositivo para hidratação imediata e redirecionamento pós-pareamento para `/o/:orgSlug/u/:unitSlug/<superficie>`.
- **Consultas públicas de acompanhamento (`/api/v1/publico/*`)**:
  - Adicionar rota `POST /api/v1/publico/o/:orgSlug/u/:unitSlug/consultar` com rate-limit composto por `IP + orgSlug + unitSlug`.
  - Manter `POST /api/v1/publico/unidades/:slug/consultar` usando a função legada endurecida, retornando erro controlado de não encontrado ou ambiguidade sem expor dados de outras **Organizações**.
  - Incluir `organizacao_nome` e `organizacao_slug` na resposta de `GET /api/v1/publico/senhas/:token` e no snapshot/eventos do stream público de senha.
- **Snapshots dos streams SSE (`totem`, `tv`, `station`, `noc`)**: incluir metadados autoritativos da **Organização** (`nome`, `slug`) e da **Unidade** (`nome`, `slug`) nos snapshots iniciais (e no stream da **TV de Salão**, também incluir informação de escopo ativo do dispositivo conectado).
  - **Conformidade LGPD no stream da TV de Salão**: quando `modo_privacidade_lgpd = true` e o dispositivo `tv` possuir filtros em `dispositivo_escopos`, o servidor não deve expor nomes de **Destinos** ou **Filas** potencialmente sensíveis nos metadados de escopo do snapshot da **TV de Salão**; nesse caso, enviar apenas indicação segura (por exemplo, quantidade de áreas filtradas ou indicador genérico `"Painel filtrado por área"`, expondo nomes de **Etapa**/**Destino** apenas quando `modo_privacidade_lgpd = false`).

### 5. Endurecimento do Cookie de Dispositivo

- Restringir o `Path` do cookie `qflow_device` da raiz `/` para `/api/v1`, impedindo o tráfego do segredo de longa duração em requisições de HTML, scripts, estilos e mídia estática, preservando a omissão de `Domain` (*host-only*), `HttpOnly`, `SameSite=Lax` e `Secure` condicional à origem HTTPS (para manter compatibilidade com Docker *on-premise* em HTTP local).
- Na revogação de dispositivo ou erro de credencial expirada/inválida, instruir a limpeza do cookie em ambos os caminhos (`/` e `/api/v1`) para evitar persistência de cookies legados em navegadores já pareados anteriormente.

### 6. Visibilidade de Contexto nas Superfícies, Links Administrativos e Totem

- **TV de Salão**: exibir no cabeçalho, de forma calma e discreta, o lockup `Organização · Unidade` sem comprometer a proporção 65%/35% nem o foco tipográfico nas **Senhas**. Quando o dispositivo conectado possuir filtros em `dispositivo_escopos`, exibir um chip discreto indicando que a exibição está filtrada (respeitando a redação LGPD descrita na seção de contratos SSE).
- **Totem**: exibir `Organização · Unidade` no cabeçalho institucional para confirmação imediata antes da emissão de **Senha**. Na tela de confirmação e no comprovante térmico de 80mm, atualizar a URL curta exibida para `/o/:orgSlug/u/:unitSlug` (mantendo o QR Code apontando para `/s/<token>`).
- **Painel da Mesa** e **NOC Gerencial**: exibir pílula persistente `Organização · Unidade` e indicador discreto do modo de sessão ativo (dispositivo pareado com apelido vs. sessão humana administrativa/operador). Seletores de **Unidade** para usuários multi-unidade no **Painel Administrativo**, **NOC Gerencial** e painel da **Organização** devem navegar para a URL canônica da **Unidade** selecionada.
- **Painel Administrativo**: unificar a barra de acesso rápido no topo e a lista de URLs copiáveis da aba de dispositivos para exibir, copiar e abrir exclusivamente as URLs canônicas `/o/:orgSlug/u/:unitSlug/<superficie>` (e `/parear` neutro para pareamento de novos equipamentos).

---

## Testing Decisions

Todos os testes devem validar exclusivamente **comportamento externo observável** (resolução de rotas na URL, conteúdo/telas renderizadas, chamadas de rede/SSE emitidas, respostas HTTP, headers `Set-Cookie` e comportamento de persistência/RLS no PostgreSQL), sem testar estado interno de stores ou detalhes de implementação.

1. **Seam 1 — Roteamento SPA e Isolamento de Sessão (Camada Web Router + Fetch Interceptado)**:
   - Seguindo a prior art já existente na suíte de testes de rotas e acesso do pacote web, testar o roteador completo (`AppRoutes` sobre `MemoryRouter` com `fetch` controlado):
     - Navegação direta para `/o/:orgSlug/u/:unitSlug/tv`, `totem`, `mesa`, `noc` e `admin` em modo **Dispositivo Pareado** e em modo **Sessão Humana**.
     - Todos os cenários da matriz *fail-closed*: dispositivo pareado em outra **Unidade**/**Organização** exibindo tela de divergência sem vazar dados da outra unidade; dispositivo de tipo incorreto bloqueado/redirecionado; usuário humano sem acesso à **Organização**/**Unidade** recebendo erro genérico sem fallback para a primeira **Unidade**; sessão mista (humano autorizado + cookie de dispositivo de outro local) operando corretamente com `Bearer` JWT e sem heartbeat do dispositivo antigo.
     - Fluxo de `/parear`: após confirmação, redirecionamento automático (`replace`) para `/o/:orgSlug/u/:unitSlug/<superficie>`.
     - Redirecionadores legados (`/tv`, `/totem`, `/mesa`, `/noc`, `/admin`, `/org`) redirecionando com 1 **Unidade** e exibindo seletor explícito quando houver múltiplas **Unidades**.
     - Geração das URLs canônicas nos botões/links do **Painel Administrativo** e na tela de confirmação/recibo do **Totem**.
     - Exibição de `Organização · Unidade` na **TV de Salão** e do indicador discreto de escopo filtrado respeitando `modo_privacidade_lgpd` (sem vazar nomes de **Destino**/**Fila** quando LGPD ativo).

2. **Seam 2 — Integração API + PostgreSQL RLS + Suíte Adversarial**:
   - Seguindo a prior art das suítes de integração e segurança adversarial da API sobre PostgreSQL real com RLS forçado:
     - Criação de **Unidades** com o mesmo `slug` (ex.: `matriz`) em duas **Organizações** distintas com sucesso (`UNIQUE (organizacao_id, slug)`), e rejeição `409` apenas dentro da mesma **Organização**.
     - Consulta pública em `POST /api/v1/publico/o/:orgSlug/u/:unitSlug/consultar` isolando corretamente duas **Unidades** de **Organizações** diferentes com o mesmo `slug` e mesma **Senha**; verificação de que a rota legada `/api/v1/publico/unidades/:slug/consultar` funciona quando inequívoca e falha de forma segura quando ambígua entre **Organizações**.
     - Enriquecimento dos payloads de `/api/v1/auth/me`, `/api/v1/pareamento/:codigo/status`, `/api/v1/dispositivos/sessao/refresh`, `/api/v1/publico/senhas/:token` e snapshots dos streams SSE (incluindo redação LGPD de escopos na TV).
     - Validação de header `Set-Cookie` de `qflow_device` com `Path=/api/v1` e limpeza em `/` e `/api/v1` na revogação.
     - Testes adversariais garantindo ausência de vazamento cross-tenant em consultas de slugs, bloqueio de redirecionamento aberto em `?next=` e consistência *fail-closed* nas rotas escopadas.

---

## Out of Scope

- Roteamento por subdomínio (`<org>.qflow.app`) ou configuração de domínios customizados por cliente (CNAME e emissão dinâmica de certificados TLS).
- Alteração do formato de URLs efêmeras do QR Code de acompanhamento (`/s/:token`) ou de convites de organização (`/convites/:token`).
- Alterações no modo de demonstração offline (`/demo`), que permanece isolado com transporte local em memória.
- Histórico automático de redirecionamentos `301` caso um administrador altere manualmente o `slug` de uma **Organização** ou **Unidade** já em produção.
- Rota `/parear` pré-escopada por **Organização**/**Unidade** antes da autenticação.

---

## Further Notes

- **Compatibilidade na migração de dados**: em bancos existentes, os slugs atuais de `unidades` continuam válidos após a troca da constraint única global pela composta `(organizacao_id, slug)`. Como o alias `/u/:slug` continua funcionando para slugs inequívocos, comprovantes já impressos antes da atualização continuam operando durante a transição.
- **Limpeza progressiva de cookies legados**: navegadores que já possuíam `qflow_device` gravado anteriormente com `Path=/` receberão o novo cookie em `Path=/api/v1` no próximo pareamento ou renovação e terão ambos os caminhos limpos ao serem revogados, evitando cookies fantasma duplicados durante a janela de migração.
