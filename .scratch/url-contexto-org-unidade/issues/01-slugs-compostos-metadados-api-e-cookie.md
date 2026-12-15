# 01: Unicidade composta de slug de Unidade, metadados de Organização/Unidade na API e endurecimento do cookie de dispositivo

**What to build:** Migrar a unicidade de `slug` de **Unidade** no banco de dados para o escopo composto por **Organização** (`organizacao_id, slug`), padronizar a validação de slugs nos contratos compartilhados, enriquecer os endpoints de sessão humana e de **Dispositivo Pareado** com os metadados de **Organização** e **Unidade** (`nome` e `slug`) e restringir o cookie `qflow_device` ao prefixo `/api/v1` (com limpeza dual na revogação/logout), mantendo compatibilidade total com as telas atuais até a ativação das novas rotas, conforme [spec.md](../spec.md) e [GLOSSARY.md](../../../GLOSSARY.md).

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] A migração de banco substitui a restrição única global do `slug` de **Unidade** pela restrição composta única por `(organizacao_id, slug)` (iniciando por `organizacao_id`), preservando todos os slugs existentes sem indisponibilidade e permitindo que duas **Organizações** distintas criem **Unidades** com o mesmo `slug` (ex.: `matriz`), rejeitando `409` apenas quando houver conflito dentro da mesma **Organização**.
- [ ] Os contratos e validações de entrada normalizam para minúsculas e validam tanto o `slug` da **Organização** quanto o da **Unidade** conforme o padrão `^[a-z0-9]+(?:-[a-z0-9]+)*$` com comprimento entre 2 e 63 caracteres.
- [ ] O endpoint de perfil autenticado (`/api/v1/auth/me`) passa a retornar também o objeto `organizacao` (`id`, `nome`, `slug`) quando o usuário pertence a uma **Organização** (ou `null` para `super_admin`), mantendo os campos existentes de usuário e **Unidades**.
- [ ] Os endpoints `/api/v1/pareamento/:codigo/status` e `/api/v1/dispositivos/sessao/refresh` passam a retornar os metadados completos de contexto do **Dispositivo Pareado** (`organizacao_slug`, `organizacao_nome`, `unidade_slug` e `unidade_nome`), e o cliente persiste esses metadados no armazenamento local do dispositivo para hidratação imediata.
- [ ] O cookie `qflow_device` passa a ser emitido com `Path=/api/v1` (mantendo omissão de `Domain`, `HttpOnly`, `SameSite=Lax` e `Secure` condicional à origem HTTPS), e fluxos de revogação ou limpeza de credencial expirada instruem a remoção do cookie tanto em `/` quanto em `/api/v1` para eliminar cookies legados em navegadores já pareados.
- [ ] Testes automatizados de integração na API contra PostgreSQL com Row-Level Security ativo (Seam 2) validam a unicidade composta entre duas **Organizações** (sem vazamento cross-tenant via `23505`), os novos payloads enriquecidos e os cabeçalhos `Set-Cookie` de emissão e limpeza dual.
