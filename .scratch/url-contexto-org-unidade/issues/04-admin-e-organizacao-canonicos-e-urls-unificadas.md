# 04: Painel Administrativo e Gestão da Organização canônicos com URLs unificadas

**What to build:** Colocar o **Painel Administrativo** da **Unidade** (`/o/:orgSlug/u/:unitSlug/admin`) e a gestão consolidada da **Organização** (`/o/:orgSlug/org`) sob os layouts canônicos *fail-closed* exibindo **`Organização · Unidade`** (e o nome da **Organização** na visão consolidada), unificar todos os links rápidos e copiáveis do painel para emitir exclusivamente URLs canônicas `/o/:orgSlug/u/:unitSlug/<superficie>` (além de `/parear` neutro), fazer seletores de **Unidade** navegarem por URL e converter `/admin` e `/org` em redirecionadores canônicos inteligentes, conforme [spec.md](../spec.md) e [GLOSSARY.md](../../../GLOSSARY.md).

**Blocked by:** [02: Roteador canônico /o/:orgSlug/u/:unitSlug/* fail-closed e TV de Salão com exibição da Unidade e escopo](./02-roteador-canonico-fail-closed-e-tv-de-salao.md)

**Status:** ready-for-agent

- [ ] As rotas `/o/:orgSlug/org` e `/o/:orgSlug/u/:unitSlug/admin` operam sob `OrgScopeLayout` e `UnitScopeLayout` com validação estrita de papel (`org_admin` / `unit_admin`) e correspondência de `:orgSlug` e `:unitSlug` sem fallbacks silenciosos.
- [ ] O cabeçalho do **Painel Administrativo** exibe de forma visível **`Organização · Unidade`**, e o cabeçalho da visão consolidada em `/o/:orgSlug/org` exibe o nome da **Organização** (e a identificação de cada **Unidade** com seu caminho canônico).
- [ ] Tanto a barra superior de acesso rápido às telas da **Unidade** quanto a seção *Acessos e URLs da Unidade* geram, exibem, copiam e abrem exclusivamente as URLs canônicas `/o/:orgSlug/u/:unitSlug/totem`, `/o/:orgSlug/u/:unitSlug/mesa`, `/o/:orgSlug/u/:unitSlug/tv`, `/o/:orgSlug/u/:unitSlug/noc`, `/o/:orgSlug/u/:unitSlug` (acompanhamento no celular) e `/parear` (neutro), eliminando URLs nuas e parâmetros `?unidade=<uuid>`.
- [ ] Os seletores de **Unidade** no **Painel Administrativo** e os links de acesso à **Unidade** na tela da **Organização** navegam para a URL canônica da **Unidade** selecionada (permitindo múltiplas abas independentes em **Unidades** distintas), e o fluxo pós-login e pós-convite redireciona para as rotas canônicas correspondentes.
- [ ] As rotas legadas `/admin` e `/org` atuam exclusivamente como redirecionadores canônicos inteligentes (com seletor explícito de **Unidade** quando houver múltiplas **Unidades** em `/admin`, ou redirecionamento para `/login` quando não autenticado).
- [ ] Testes automatizados na Seam 1 validam a navegação e isolamento de `/o/:orgSlug/org` e `/o/:orgSlug/u/:unitSlug/admin`, a exibição visível de **Organização** e **Unidade**, a geração de todas as URLs canônicas nos botões/cópias do painel e os redirecionadores `/admin` e `/org`.
