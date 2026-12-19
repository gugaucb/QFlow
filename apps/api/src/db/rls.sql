-- QFlow SaaS v1 — Native PostgreSQL 16+ Row-Level Security & SECURITY DEFINER Lookups
-- Must be executed as qflow_migrator (table owner with BYPASSRLS, NOSUPERUSER) after Drizzle migrations.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'qflow_app') THEN
    CREATE ROLE qflow_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS NOREPLICATION;
  END IF;
END
$$;

-- 1. Enable and force RLS across all 24 tables
ALTER TABLE organizacoes ENABLE ROW LEVEL SECURITY;
ALTER TABLE organizacoes FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON organizacoes;
CREATE POLICY tenant_isolation ON organizacoes
  AS PERMISSIVE FOR ALL TO qflow_app
  USING (
    id = NULLIF(current_setting('app.organizacao_id', true), '')::uuid
    OR current_setting('app.rls_mode', true) = 'platform_admin'
  )
  WITH CHECK (
    id = NULLIF(current_setting('app.organizacao_id', true), '')::uuid
    OR current_setting('app.rls_mode', true) = 'platform_admin'
  );

ALTER TABLE auditoria_plataforma ENABLE ROW LEVEL SECURITY;
ALTER TABLE auditoria_plataforma FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS platform_admin_only ON auditoria_plataforma;
CREATE POLICY platform_admin_only ON auditoria_plataforma
  AS PERMISSIVE FOR ALL TO qflow_app
  USING (current_setting('app.rls_mode', true) = 'platform_admin')
  WITH CHECK (current_setting('app.rls_mode', true) = 'platform_admin');

ALTER TABLE outbox_eventos ENABLE ROW LEVEL SECURITY;
ALTER TABLE outbox_eventos FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS platform_admin_only ON outbox_eventos;
CREATE POLICY platform_admin_only ON outbox_eventos
  AS PERMISSIVE FOR ALL TO qflow_app
  USING (current_setting('app.rls_mode', true) = 'platform_admin')
  WITH CHECK (current_setting('app.rls_mode', true) = 'platform_admin');

DO $$
DECLARE
  tbl text;
  tenant_tables text[] := ARRAY[
    'unidades',
    'usuarios',
    'convites_organizacao',
    'usuario_unidades',
    'sessoes',
    'atendentes',
    'etapas',
    'destinos',
    'filas',
    'mesas',
    'mesa_filas',
    'dispositivos_pareados',
    'dispositivo_escopos',
    'codigos_pareamento',
    'expedientes',
    'contadores_senha',
    'swrr_scopes',
    'senhas',
    'passagens',
    'eventos_senha',
    'chaves_idempotencia'
  ];
BEGIN
  FOREACH tbl IN ARRAY tenant_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I AS PERMISSIVE FOR ALL TO qflow_app '
      'USING (organizacao_id = NULLIF(current_setting(''app.organizacao_id'', true), '''')::uuid OR current_setting(''app.rls_mode'', true) = ''platform_admin'') '
      'WITH CHECK (organizacao_id = NULLIF(current_setting(''app.organizacao_id'', true), '''')::uuid OR current_setting(''app.rls_mode'', true) = ''platform_admin'')',
      tbl
    );
  END LOOP;
END
$$;

-- 2. Least-privilege grants for qflow_app runtime role
GRANT USAGE ON SCHEMA public TO qflow_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO qflow_app;
REVOKE UPDATE, DELETE ON TABLE eventos_senha FROM qflow_app;
REVOKE UPDATE, DELETE ON TABLE auditoria_plataforma FROM qflow_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO qflow_app;

-- 3. Five minimal-scope, read-only SECURITY DEFINER functions for pre-tenant flows

DROP FUNCTION IF EXISTS fn_lookup_senha_por_token(text);
CREATE FUNCTION fn_lookup_senha_por_token(p_token text)
RETURNS TABLE (
  organizacao_id uuid,
  organizacao_nome text,
  organizacao_slug text,
  unidade_id uuid,
  unidade_nome text,
  unidade_slug text,
  expediente_id uuid,
  senha_id uuid,
  codigo varchar(10),
  fila_id uuid,
  fila_cor_swatch text,
  passagem_id uuid,
  estado text,
  etapa_atual text,
  destino_atual text,
  mesa_atual text,
  total_chamadas integer,
  chamada_em timestamptz,
  token_expira_em timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT
    s.organizacao_id,
    o.nome AS organizacao_nome,
    o.slug AS organizacao_slug,
    s.unidade_id,
    u.nome AS unidade_nome,
    u.slug AS unidade_slug,
    s.expediente_id,
    s.id AS senha_id,
    s.codigo,
    s.fila_id,
    f.cor_swatch AS fila_cor_swatch,
    p.id AS passagem_id,
    p.estado,
    e.nome AS etapa_atual,
    d.nome AS destino_atual,
    m.nome AS mesa_atual,
    COALESCE(p.total_chamadas, 0) AS total_chamadas,
    p.chamada_em,
    s.token_expira_em
  FROM senhas s
  INNER JOIN organizacoes o ON o.id = s.organizacao_id
  INNER JOIN unidades u ON u.id = s.unidade_id
  INNER JOIN filas f ON f.id = s.fila_id
  LEFT JOIN LATERAL (
    SELECT p_inner.*
    FROM passagens p_inner
    WHERE p_inner.senha_id = s.id
    ORDER BY p_inner.ordem DESC
    LIMIT 1
  ) p ON true
  LEFT JOIN etapas e ON e.id = p.etapa_id
  LEFT JOIN destinos d ON d.id = p.destino_id
  LEFT JOIN mesas m ON m.id = p.mesa_id
  WHERE s.token_publico IS NOT NULL
    AND s.token_publico = p_token
    AND s.token_expira_em IS NOT NULL
    AND s.token_expira_em > NOW()
    AND o.status = 'ativa'
  LIMIT 1;
$$;

DROP FUNCTION IF EXISTS fn_lookup_senha_por_codigo(text, text, text);
CREATE FUNCTION fn_lookup_senha_por_codigo(
  p_slug text,
  p_codigo text,
  p_verificador text
)
RETURNS TABLE (
  token_publico text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  WITH matched_units AS (
    SELECT u.id AS unidade_id, u.organizacao_id
    FROM unidades u
    INNER JOIN organizacoes o ON o.id = u.organizacao_id
    WHERE lower(u.slug) = lower(p_slug)
      AND o.status = 'ativa'
  )
  SELECT
    s.token_publico
  FROM matched_units mu
  INNER JOIN senhas s
    ON s.unidade_id = mu.unidade_id
   AND s.organizacao_id = mu.organizacao_id
  WHERE (SELECT COUNT(*) FROM matched_units) = 1
    AND upper(s.codigo) = upper(p_codigo)
    AND upper(s.codigo_verificador) = upper(p_verificador)
    AND s.token_publico IS NOT NULL
    AND s.token_expira_em IS NOT NULL
    AND s.token_expira_em > NOW()
  ORDER BY s.emitida_em DESC
  LIMIT 1;
$$;

DROP FUNCTION IF EXISTS fn_lookup_senha_por_codigo_escopado(text, text, text, text);
CREATE FUNCTION fn_lookup_senha_por_codigo_escopado(
  p_org_slug text,
  p_unit_slug text,
  p_codigo text,
  p_verificador text
)
RETURNS TABLE (
  token_publico text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT
    s.token_publico
  FROM organizacoes o
  INNER JOIN unidades u ON u.organizacao_id = o.id
  INNER JOIN senhas s
    ON s.unidade_id = u.id
   AND s.organizacao_id = o.id
  WHERE lower(o.slug) = lower(p_org_slug)
    AND lower(u.slug) = lower(p_unit_slug)
    AND upper(s.codigo) = upper(p_codigo)
    AND upper(s.codigo_verificador) = upper(p_verificador)
    AND s.token_publico IS NOT NULL
    AND s.token_expira_em IS NOT NULL
    AND s.token_expira_em > NOW()
    AND o.status = 'ativa'
  ORDER BY s.emitida_em DESC
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION fn_lookup_usuario_login(p_email text)
RETURNS TABLE (
  usuario_id uuid,
  organizacao_id uuid,
  organizacao_status text,
  nome text,
  email text,
  senha_hash text,
  papel text,
  ativo boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT
    u.id AS usuario_id,
    u.organizacao_id,
    o.status AS organizacao_status,
    u.nome,
    u.email,
    u.senha_hash,
    u.papel,
    u.ativo
  FROM usuarios u
  LEFT JOIN organizacoes o ON o.id = u.organizacao_id
  WHERE lower(u.email) = lower(p_email)
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION fn_lookup_codigo_pareamento(p_codigo text)
RETURNS TABLE (
  id uuid,
  codigo varchar(6),
  status text,
  organizacao_id uuid,
  unidade_id uuid,
  dispositivo_id uuid,
  device_secret_entregue_em timestamptz,
  expira_em timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT
    cp.id,
    cp.codigo,
    cp.status,
    cp.organizacao_id,
    cp.unidade_id,
    cp.dispositivo_id,
    cp.device_secret_entregue_em,
    cp.expira_em
  FROM codigos_pareamento cp
  WHERE upper(cp.codigo) = upper(p_codigo)
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION fn_lookup_senha_por_token(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION fn_lookup_senha_por_codigo(text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION fn_lookup_senha_por_codigo_escopado(text, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION fn_lookup_usuario_login(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION fn_lookup_codigo_pareamento(text) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION fn_lookup_senha_por_token(text) TO qflow_app;
GRANT EXECUTE ON FUNCTION fn_lookup_senha_por_codigo(text, text, text) TO qflow_app;
GRANT EXECUTE ON FUNCTION fn_lookup_senha_por_codigo_escopado(text, text, text, text) TO qflow_app;
GRANT EXECUTE ON FUNCTION fn_lookup_usuario_login(text) TO qflow_app;
GRANT EXECUTE ON FUNCTION fn_lookup_codigo_pareamento(text) TO qflow_app;
