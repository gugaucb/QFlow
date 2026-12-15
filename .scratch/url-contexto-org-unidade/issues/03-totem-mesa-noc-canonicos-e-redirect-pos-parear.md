# 03: Totem, Painel da Mesa e NOC Gerencial em URLs canônicas com exibição da Unidade e redirecionamento pós-parear

**What to build:** Migrar o **Totem**, o **Painel da Mesa** e o **NOC Gerencial** para as rotas canônicas sob `/o/:orgSlug/u/:unitSlug/*` com exibição clara de **`Organização · Unidade`** em cada tela (além do indicador de modo de acesso nas telas da equipe), enriquecer os respectivos streams SSE, atualizar `/parear` para redirecionar automaticamente à URL canônica após a confirmação administrativa e converter `/totem`, `/mesa` e `/noc` em redirecionadores canônicos inteligentes, conforme [spec.md](../spec.md) e [GLOSSARY.md](../../../GLOSSARY.md).

**Blocked by:** [02: Roteador canônico /o/:orgSlug/u/:unitSlug/* fail-closed e TV de Salão com exibição da Unidade e escopo](./02-roteador-canonico-fail-closed-e-tv-de-salao.md)

**Status:** ready-for-agent

- [ ] As rotas `/o/:orgSlug/u/:unitSlug/totem`, `/o/:orgSlug/u/:unitSlug/mesa` (preservando suporte ao parâmetro opcional `?mesa=<id>`) e `/o/:orgSlug/u/:unitSlug/noc` operam sob o layout centralizado *fail-closed*, eliminando resolução duplicada de sessão em cada superfície.
- [ ] Os snapshots iniciais de `/stream/totem`, `/stream/station` e `/stream/noc` passam a incluir metadados autoritativos de `organizacao` (`nome`, `slug`) e `unidade` (`nome`, `slug`).
- [ ] O **Totem**, o **Painel da Mesa** e o **NOC Gerencial** exibem de forma clara e visível **`Organização · Unidade`** no cabeçalho (sem quebrar acessibilidade WCAG AAA, trava de polaridade nem ergonomia de tela enxuta).
- [ ] O **Painel da Mesa** e o **NOC Gerencial** exibem um indicador discreto do modo de sessão ativo (**Dispositivo Pareado** com apelido vs. sessão humana), e o seletor de **Unidade** no **NOC Gerencial** para administradores multi-unidade navega para `/o/:orgSlug/u/:unitSlug/noc`.
- [ ] A tela `/parear` permanece neutra e global antes da autenticação e, imediatamente após a confirmação administrativa do código, redireciona (`replace`) o **Dispositivo Pareado** para sua URL canônica `/o/:orgSlug/u/:unitSlug/<superficie>`.
- [ ] As rotas legadas `/totem`, `/mesa` e `/noc` atuam exclusivamente como redirecionadores canônicos inteligentes (redirecionam quando há dispositivo compatível ou **Unidade** única, exibem seletor explícito de **Unidade** quando o usuário humano possui múltiplas **Unidades**, ou encaminham para `/parear` / `/login`).
- [ ] Testes automatizados nas Seams 1 e 2 validam as três superfícies nas URLs canônicas, a exibição visível da **Organização** e da **Unidade** nos cabeçalhos, o redirecionamento pós-`/parear`, o isolamento entre **Painel da Mesa** e **NOC Gerencial** e os redirecionadores legados.
