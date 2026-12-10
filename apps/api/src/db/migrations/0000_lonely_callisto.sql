CREATE TABLE "atendentes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organizacao_id" uuid NOT NULL,
	"unidade_id" uuid NOT NULL,
	"usuario_id" uuid,
	"nome" text NOT NULL,
	"modo_autenticacao" text NOT NULL,
	"pin_lookup_hmac" text,
	"pin_pepper_version" smallint DEFAULT 1 NOT NULL,
	"pin_hash" text,
	"ativo" boolean DEFAULT true NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_atendentes_modo_autenticacao" CHECK ("atendentes"."modo_autenticacao" IN ('pin', 'conta_individual')),
	CONSTRAINT "chk_atendentes_pin_pepper_version" CHECK ("atendentes"."pin_pepper_version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "auditoria_plataforma" (
	"seq" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "auditoria_plataforma_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"id" uuid NOT NULL,
	"ator_super_admin_id" uuid NOT NULL,
	"organizacao_alvo_id" uuid,
	"acao" text NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"ip" "inet" NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "auditoria_plataforma_id_unique" UNIQUE("id")
);
--> statement-breakpoint
CREATE TABLE "chaves_idempotencia" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organizacao_id" uuid NOT NULL,
	"ator_chave" text NOT NULL,
	"metodo" varchar(10) NOT NULL,
	"rota" text NOT NULL,
	"chave" text NOT NULL,
	"payload_hash" text NOT NULL,
	"status" text NOT NULL,
	"status_http" integer,
	"resposta_json" jsonb,
	"expira_em" timestamp with time zone NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_chaves_idempotencia_escopo" UNIQUE("organizacao_id","ator_chave","metodo","rota","chave"),
	CONSTRAINT "chk_chaves_idempotencia_status" CHECK ("chaves_idempotencia"."status" IN ('em_andamento', 'concluida'))
);
--> statement-breakpoint
CREATE TABLE "codigos_pareamento" (
	"id" uuid PRIMARY KEY NOT NULL,
	"codigo" varchar(6) NOT NULL,
	"status" text DEFAULT 'pendente' NOT NULL,
	"organizacao_id" uuid,
	"unidade_id" uuid,
	"dispositivo_id" uuid,
	"device_secret_entregue_em" timestamp with time zone,
	"expira_em" timestamp with time zone NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "codigos_pareamento_codigo_unique" UNIQUE("codigo"),
	CONSTRAINT "chk_codigos_pareamento_status" CHECK ("codigos_pareamento"."status" IN ('pendente', 'pareado', 'expirado'))
);
--> statement-breakpoint
CREATE TABLE "contadores_senha" (
	"expediente_id" uuid NOT NULL,
	"fila_id" uuid NOT NULL,
	"organizacao_id" uuid NOT NULL,
	"ultimo_numero" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "pk_contadores_senha" PRIMARY KEY("expediente_id","fila_id"),
	CONSTRAINT "chk_contadores_senha_ultimo_numero" CHECK ("contadores_senha"."ultimo_numero" >= 0)
);
--> statement-breakpoint
CREATE TABLE "convites_organizacao" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organizacao_id" uuid NOT NULL,
	"email" text NOT NULL,
	"token_hash" text NOT NULL,
	"papel" text NOT NULL,
	"expira_em" timestamp with time zone NOT NULL,
	"aceito_em" timestamp with time zone,
	"criado_por_usuario_id" uuid NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "convites_organizacao_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "chk_convites_organizacao_papel" CHECK ("convites_organizacao"."papel" IN ('org_admin', 'unit_admin'))
);
--> statement-breakpoint
CREATE TABLE "destinos" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organizacao_id" uuid NOT NULL,
	"unidade_id" uuid NOT NULL,
	"etapa_id" uuid NOT NULL,
	"nome" text NOT NULL,
	"sla_minutos" integer,
	"ativo" boolean DEFAULT true NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_destinos_sla_minutos" CHECK ("destinos"."sla_minutos" IS NULL OR "destinos"."sla_minutos" >= 1)
);
--> statement-breakpoint
CREATE TABLE "dispositivo_escopos" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organizacao_id" uuid NOT NULL,
	"dispositivo_id" uuid NOT NULL,
	"etapa_id" uuid,
	"destino_id" uuid,
	CONSTRAINT "chk_dispositivo_escopos_non_empty" CHECK ("dispositivo_escopos"."etapa_id" IS NOT NULL OR "dispositivo_escopos"."destino_id" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "dispositivos_pareados" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organizacao_id" uuid NOT NULL,
	"unidade_id" uuid NOT NULL,
	"tipo" text NOT NULL,
	"apelido" text NOT NULL,
	"mesa_padrao_id" uuid,
	"device_secret_hash" text NOT NULL,
	"ultimo_heartbeat_em" timestamp with time zone,
	"revogado_em" timestamp with time zone,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dispositivos_pareados_device_secret_hash_unique" UNIQUE("device_secret_hash"),
	CONSTRAINT "chk_dispositivos_pareados_tipo" CHECK ("dispositivos_pareados"."tipo" IN ('totem', 'tv', 'station', 'noc')),
	CONSTRAINT "chk_dispositivos_pareados_mesa_padrao_station" CHECK ("dispositivos_pareados"."mesa_padrao_id" IS NULL OR "dispositivos_pareados"."tipo" = 'station')
);
--> statement-breakpoint
CREATE TABLE "etapas" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organizacao_id" uuid NOT NULL,
	"unidade_id" uuid NOT NULL,
	"nome" text NOT NULL,
	"ordem" integer NOT NULL,
	"rotulo_mesa" text NOT NULL,
	"meta_tma_minutos" integer,
	"ativo" boolean DEFAULT true NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_etapas_ordem" CHECK ("etapas"."ordem" >= 1),
	CONSTRAINT "chk_etapas_meta_tma_minutos" CHECK ("etapas"."meta_tma_minutos" IS NULL OR "etapas"."meta_tma_minutos" >= 1)
);
--> statement-breakpoint
CREATE TABLE "eventos_senha" (
	"seq" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "eventos_senha_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"id" uuid NOT NULL,
	"organizacao_id" uuid NOT NULL,
	"unidade_id" uuid NOT NULL,
	"expediente_id" uuid NOT NULL,
	"senha_id" uuid NOT NULL,
	"passagem_id" uuid,
	"tipo" text NOT NULL,
	"mesa_id" uuid,
	"atendente_id" uuid,
	"ator_usuario_id" uuid,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "eventos_senha_id_unique" UNIQUE("id"),
	CONSTRAINT "chk_eventos_senha_tipo" CHECK ("eventos_senha"."tipo" IN ('emissao', 'chamada', 'rechamada', 'pulo', 'reinsercao', 'encaminhamento', 'reencaminhamento', 'conclusao', 'expiracao', 'devolucao_pausa', 'troca_atendente', 'encerramento_automatico'))
);
--> statement-breakpoint
CREATE TABLE "expedientes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organizacao_id" uuid NOT NULL,
	"unidade_id" uuid NOT NULL,
	"data_operacional" date NOT NULL,
	"status" text DEFAULT 'aberto' NOT NULL,
	"aberto_em" timestamp with time zone DEFAULT now() NOT NULL,
	"encerrado_em" timestamp with time zone,
	"encerrado_por" text,
	CONSTRAINT "uq_expedientes_unidade_data" UNIQUE("unidade_id","data_operacional"),
	CONSTRAINT "chk_expedientes_status" CHECK ("expedientes"."status" IN ('aberto', 'drenando', 'encerrado')),
	CONSTRAINT "chk_expedientes_encerrado_por" CHECK ("expedientes"."encerrado_por" IS NULL OR "expedientes"."encerrado_por" IN ('manual_drenagem', 'manual_imediato', 'auto_virada'))
);
--> statement-breakpoint
CREATE TABLE "filas" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organizacao_id" uuid NOT NULL,
	"unidade_id" uuid NOT NULL,
	"nome" text NOT NULL,
	"prefixo" varchar(2) NOT NULL,
	"obrigatoria" boolean DEFAULT false NOT NULL,
	"peso" integer NOT NULL,
	"sla_minutos" integer,
	"encaminha_por_padrao" boolean DEFAULT false NOT NULL,
	"descricao_curta" text,
	"icone" text NOT NULL,
	"cor_swatch" text NOT NULL,
	"ativo" boolean DEFAULT true NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_filas_unidade_prefixo" UNIQUE("unidade_id","prefixo"),
	CONSTRAINT "chk_filas_prefixo" CHECK ("filas"."prefixo" ~ '^[A-Z]{1,2}$'),
	CONSTRAINT "chk_filas_peso" CHECK ("filas"."peso" >= 1),
	CONSTRAINT "chk_filas_sla_minutos" CHECK ("filas"."sla_minutos" IS NULL OR "filas"."sla_minutos" >= 1),
	CONSTRAINT "chk_filas_cor_swatch" CHECK ("filas"."cor_swatch" IN ('crimson', 'cobalt', 'emerald', 'teal', 'amber', 'violet', 'rose', 'slate'))
);
--> statement-breakpoint
CREATE TABLE "mesa_filas" (
	"mesa_id" uuid NOT NULL,
	"fila_id" uuid NOT NULL,
	"organizacao_id" uuid NOT NULL,
	CONSTRAINT "pk_mesa_filas" PRIMARY KEY("mesa_id","fila_id")
);
--> statement-breakpoint
CREATE TABLE "mesas" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organizacao_id" uuid NOT NULL,
	"unidade_id" uuid NOT NULL,
	"etapa_id" uuid NOT NULL,
	"destino_id" uuid NOT NULL,
	"nome" text NOT NULL,
	"status" text DEFAULT 'fechada' NOT NULL,
	"atendente_atual_id" uuid,
	"pin_tentativas_falhas" integer DEFAULT 0 NOT NULL,
	"pin_bloqueada_ate" timestamp with time zone,
	"ativo" boolean DEFAULT true NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_mesas_status" CHECK ("mesas"."status" IN ('aberta', 'pausa', 'fechada')),
	CONSTRAINT "chk_mesas_pin_tentativas_falhas" CHECK ("mesas"."pin_tentativas_falhas" >= 0)
);
--> statement-breakpoint
CREATE TABLE "organizacoes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"nome" text NOT NULL,
	"slug" text NOT NULL,
	"status" text DEFAULT 'ativa' NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organizacoes_slug_unique" UNIQUE("slug"),
	CONSTRAINT "chk_organizacoes_status" CHECK ("organizacoes"."status" IN ('ativa', 'suspensa'))
);
--> statement-breakpoint
CREATE TABLE "passagens" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organizacao_id" uuid NOT NULL,
	"unidade_id" uuid NOT NULL,
	"expediente_id" uuid NOT NULL,
	"senha_id" uuid NOT NULL,
	"fila_id" uuid NOT NULL,
	"etapa_id" uuid NOT NULL,
	"destino_id" uuid NOT NULL,
	"ordem" integer NOT NULL,
	"estado" text DEFAULT 'esperando' NOT NULL,
	"mesa_id" uuid,
	"atendente_id" uuid,
	"sla_minutos_aplicado" integer,
	"estourou_sla" boolean,
	"entrada_em" timestamp with time zone DEFAULT now() NOT NULL,
	"chamada_em" timestamp with time zone,
	"finalizada_em" timestamp with time zone,
	"total_chamadas" integer DEFAULT 0 NOT NULL,
	"ultima_chamada_em" timestamp with time zone,
	CONSTRAINT "chk_passagens_ordem" CHECK ("passagens"."ordem" >= 1),
	CONSTRAINT "chk_passagens_estado" CHECK ("passagens"."estado" IN ('esperando', 'em_atendimento', 'concluida', 'pulada', 'expirada')),
	CONSTRAINT "chk_passagens_sla_minutos_aplicado" CHECK ("passagens"."sla_minutos_aplicado" IS NULL OR "passagens"."sla_minutos_aplicado" >= 1),
	CONSTRAINT "chk_passagens_total_chamadas" CHECK ("passagens"."total_chamadas" >= 0)
);
--> statement-breakpoint
CREATE TABLE "senhas" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organizacao_id" uuid NOT NULL,
	"unidade_id" uuid NOT NULL,
	"expediente_id" uuid NOT NULL,
	"fila_id" uuid NOT NULL,
	"codigo" varchar(10) NOT NULL,
	"numero_sequencial" integer NOT NULL,
	"peso_herdado" integer NOT NULL,
	"codigo_verificador" varchar(4) NOT NULL,
	"token_publico" text,
	"token_expira_em" timestamp with time zone,
	"emitida_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "senhas_token_publico_unique" UNIQUE("token_publico"),
	CONSTRAINT "uq_senhas_expediente_codigo" UNIQUE("expediente_id","codigo"),
	CONSTRAINT "chk_senhas_numero_sequencial" CHECK ("senhas"."numero_sequencial" >= 1),
	CONSTRAINT "chk_senhas_peso_herdado" CHECK ("senhas"."peso_herdado" >= 1)
);
--> statement-breakpoint
CREATE TABLE "sessoes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"usuario_id" uuid NOT NULL,
	"organizacao_id" uuid,
	"refresh_token_hash" text NOT NULL,
	"familia_id" uuid NOT NULL,
	"user_agent" text DEFAULT '' NOT NULL,
	"ip" "inet" NOT NULL,
	"expira_em" timestamp with time zone NOT NULL,
	"revogada_em" timestamp with time zone,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sessoes_refresh_token_hash_unique" UNIQUE("refresh_token_hash")
);
--> statement-breakpoint
CREATE TABLE "swrr_scopes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organizacao_id" uuid NOT NULL,
	"unidade_id" uuid NOT NULL,
	"expediente_id" uuid NOT NULL,
	"escopo_tipo" text NOT NULL,
	"escopo_id" uuid NOT NULL,
	"saldos_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_swrr_scopes_expediente_escopo" UNIQUE("expediente_id","escopo_tipo","escopo_id"),
	CONSTRAINT "chk_swrr_scopes_escopo_tipo" CHECK ("swrr_scopes"."escopo_tipo" IN ('unidade', 'destino'))
);
--> statement-breakpoint
CREATE TABLE "unidades" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organizacao_id" uuid NOT NULL,
	"nome" text NOT NULL,
	"slug" text NOT NULL,
	"timezone" text DEFAULT 'America/Sao_Paulo' NOT NULL,
	"hora_virada_expediente" time DEFAULT '00:00:00' NOT NULL,
	"recepcao_aberta" boolean DEFAULT false NOT NULL,
	"horario_funcionamento" text DEFAULT '' NOT NULL,
	"template_nicho" text NOT NULL,
	"modo_multi_etapa" boolean DEFAULT false NOT NULL,
	"dicionario_rotulos" jsonb NOT NULL,
	"voz_sintetizada" boolean DEFAULT true NOT NULL,
	"fonte_extra_grande_padrao" boolean DEFAULT false NOT NULL,
	"impressao_termica" boolean DEFAULT false NOT NULL,
	"midia_tv" boolean DEFAULT false NOT NULL,
	"video_propaganda_url" text,
	"modo_privacidade_lgpd" boolean DEFAULT false NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "unidades_slug_unique" UNIQUE("slug"),
	CONSTRAINT "chk_unidades_template_nicho" CHECK ("unidades"."template_nicho" IN ('saude', 'varejo', 'direto'))
);
--> statement-breakpoint
CREATE TABLE "usuario_unidades" (
	"usuario_id" uuid NOT NULL,
	"unidade_id" uuid NOT NULL,
	"organizacao_id" uuid NOT NULL,
	CONSTRAINT "pk_usuario_unidades" PRIMARY KEY("usuario_id","unidade_id")
);
--> statement-breakpoint
CREATE TABLE "usuarios" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organizacao_id" uuid,
	"nome" text NOT NULL,
	"email" text NOT NULL,
	"senha_hash" text NOT NULL,
	"papel" text NOT NULL,
	"ativo" boolean DEFAULT true NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"atualizado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_usuarios_papel" CHECK ("usuarios"."papel" IN ('super_admin', 'org_admin', 'unit_admin', 'attendant')),
	CONSTRAINT "chk_usuarios_super_admin_org_null" CHECK (("usuarios"."papel" = 'super_admin' AND "usuarios"."organizacao_id" IS NULL) OR ("usuarios"."papel" <> 'super_admin' AND "usuarios"."organizacao_id" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "atendentes" ADD CONSTRAINT "atendentes_organizacao_id_organizacoes_id_fk" FOREIGN KEY ("organizacao_id") REFERENCES "public"."organizacoes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "atendentes" ADD CONSTRAINT "atendentes_unidade_id_unidades_id_fk" FOREIGN KEY ("unidade_id") REFERENCES "public"."unidades"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "atendentes" ADD CONSTRAINT "atendentes_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auditoria_plataforma" ADD CONSTRAINT "auditoria_plataforma_ator_super_admin_id_usuarios_id_fk" FOREIGN KEY ("ator_super_admin_id") REFERENCES "public"."usuarios"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auditoria_plataforma" ADD CONSTRAINT "auditoria_plataforma_organizacao_alvo_id_organizacoes_id_fk" FOREIGN KEY ("organizacao_alvo_id") REFERENCES "public"."organizacoes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chaves_idempotencia" ADD CONSTRAINT "chaves_idempotencia_organizacao_id_organizacoes_id_fk" FOREIGN KEY ("organizacao_id") REFERENCES "public"."organizacoes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "codigos_pareamento" ADD CONSTRAINT "codigos_pareamento_organizacao_id_organizacoes_id_fk" FOREIGN KEY ("organizacao_id") REFERENCES "public"."organizacoes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "codigos_pareamento" ADD CONSTRAINT "codigos_pareamento_unidade_id_unidades_id_fk" FOREIGN KEY ("unidade_id") REFERENCES "public"."unidades"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "codigos_pareamento" ADD CONSTRAINT "codigos_pareamento_dispositivo_id_dispositivos_pareados_id_fk" FOREIGN KEY ("dispositivo_id") REFERENCES "public"."dispositivos_pareados"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contadores_senha" ADD CONSTRAINT "contadores_senha_expediente_id_expedientes_id_fk" FOREIGN KEY ("expediente_id") REFERENCES "public"."expedientes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contadores_senha" ADD CONSTRAINT "contadores_senha_fila_id_filas_id_fk" FOREIGN KEY ("fila_id") REFERENCES "public"."filas"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contadores_senha" ADD CONSTRAINT "contadores_senha_organizacao_id_organizacoes_id_fk" FOREIGN KEY ("organizacao_id") REFERENCES "public"."organizacoes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "convites_organizacao" ADD CONSTRAINT "convites_organizacao_organizacao_id_organizacoes_id_fk" FOREIGN KEY ("organizacao_id") REFERENCES "public"."organizacoes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "convites_organizacao" ADD CONSTRAINT "convites_organizacao_criado_por_usuario_id_usuarios_id_fk" FOREIGN KEY ("criado_por_usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "destinos" ADD CONSTRAINT "destinos_organizacao_id_organizacoes_id_fk" FOREIGN KEY ("organizacao_id") REFERENCES "public"."organizacoes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "destinos" ADD CONSTRAINT "destinos_unidade_id_unidades_id_fk" FOREIGN KEY ("unidade_id") REFERENCES "public"."unidades"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "destinos" ADD CONSTRAINT "destinos_etapa_id_etapas_id_fk" FOREIGN KEY ("etapa_id") REFERENCES "public"."etapas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dispositivo_escopos" ADD CONSTRAINT "dispositivo_escopos_organizacao_id_organizacoes_id_fk" FOREIGN KEY ("organizacao_id") REFERENCES "public"."organizacoes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dispositivo_escopos" ADD CONSTRAINT "dispositivo_escopos_dispositivo_id_dispositivos_pareados_id_fk" FOREIGN KEY ("dispositivo_id") REFERENCES "public"."dispositivos_pareados"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dispositivo_escopos" ADD CONSTRAINT "dispositivo_escopos_etapa_id_etapas_id_fk" FOREIGN KEY ("etapa_id") REFERENCES "public"."etapas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dispositivo_escopos" ADD CONSTRAINT "dispositivo_escopos_destino_id_destinos_id_fk" FOREIGN KEY ("destino_id") REFERENCES "public"."destinos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dispositivos_pareados" ADD CONSTRAINT "dispositivos_pareados_organizacao_id_organizacoes_id_fk" FOREIGN KEY ("organizacao_id") REFERENCES "public"."organizacoes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dispositivos_pareados" ADD CONSTRAINT "dispositivos_pareados_unidade_id_unidades_id_fk" FOREIGN KEY ("unidade_id") REFERENCES "public"."unidades"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dispositivos_pareados" ADD CONSTRAINT "dispositivos_pareados_mesa_padrao_id_mesas_id_fk" FOREIGN KEY ("mesa_padrao_id") REFERENCES "public"."mesas"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "etapas" ADD CONSTRAINT "etapas_organizacao_id_organizacoes_id_fk" FOREIGN KEY ("organizacao_id") REFERENCES "public"."organizacoes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "etapas" ADD CONSTRAINT "etapas_unidade_id_unidades_id_fk" FOREIGN KEY ("unidade_id") REFERENCES "public"."unidades"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eventos_senha" ADD CONSTRAINT "eventos_senha_organizacao_id_organizacoes_id_fk" FOREIGN KEY ("organizacao_id") REFERENCES "public"."organizacoes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eventos_senha" ADD CONSTRAINT "eventos_senha_unidade_id_unidades_id_fk" FOREIGN KEY ("unidade_id") REFERENCES "public"."unidades"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eventos_senha" ADD CONSTRAINT "eventos_senha_expediente_id_expedientes_id_fk" FOREIGN KEY ("expediente_id") REFERENCES "public"."expedientes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eventos_senha" ADD CONSTRAINT "eventos_senha_senha_id_senhas_id_fk" FOREIGN KEY ("senha_id") REFERENCES "public"."senhas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eventos_senha" ADD CONSTRAINT "eventos_senha_passagem_id_passagens_id_fk" FOREIGN KEY ("passagem_id") REFERENCES "public"."passagens"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eventos_senha" ADD CONSTRAINT "eventos_senha_mesa_id_mesas_id_fk" FOREIGN KEY ("mesa_id") REFERENCES "public"."mesas"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eventos_senha" ADD CONSTRAINT "eventos_senha_atendente_id_atendentes_id_fk" FOREIGN KEY ("atendente_id") REFERENCES "public"."atendentes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eventos_senha" ADD CONSTRAINT "eventos_senha_ator_usuario_id_usuarios_id_fk" FOREIGN KEY ("ator_usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expedientes" ADD CONSTRAINT "expedientes_organizacao_id_organizacoes_id_fk" FOREIGN KEY ("organizacao_id") REFERENCES "public"."organizacoes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expedientes" ADD CONSTRAINT "expedientes_unidade_id_unidades_id_fk" FOREIGN KEY ("unidade_id") REFERENCES "public"."unidades"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "filas" ADD CONSTRAINT "filas_organizacao_id_organizacoes_id_fk" FOREIGN KEY ("organizacao_id") REFERENCES "public"."organizacoes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "filas" ADD CONSTRAINT "filas_unidade_id_unidades_id_fk" FOREIGN KEY ("unidade_id") REFERENCES "public"."unidades"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mesa_filas" ADD CONSTRAINT "mesa_filas_mesa_id_mesas_id_fk" FOREIGN KEY ("mesa_id") REFERENCES "public"."mesas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mesa_filas" ADD CONSTRAINT "mesa_filas_fila_id_filas_id_fk" FOREIGN KEY ("fila_id") REFERENCES "public"."filas"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mesa_filas" ADD CONSTRAINT "mesa_filas_organizacao_id_organizacoes_id_fk" FOREIGN KEY ("organizacao_id") REFERENCES "public"."organizacoes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mesas" ADD CONSTRAINT "mesas_organizacao_id_organizacoes_id_fk" FOREIGN KEY ("organizacao_id") REFERENCES "public"."organizacoes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mesas" ADD CONSTRAINT "mesas_unidade_id_unidades_id_fk" FOREIGN KEY ("unidade_id") REFERENCES "public"."unidades"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mesas" ADD CONSTRAINT "mesas_etapa_id_etapas_id_fk" FOREIGN KEY ("etapa_id") REFERENCES "public"."etapas"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mesas" ADD CONSTRAINT "mesas_destino_id_destinos_id_fk" FOREIGN KEY ("destino_id") REFERENCES "public"."destinos"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mesas" ADD CONSTRAINT "mesas_atendente_atual_id_atendentes_id_fk" FOREIGN KEY ("atendente_atual_id") REFERENCES "public"."atendentes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "passagens" ADD CONSTRAINT "passagens_organizacao_id_organizacoes_id_fk" FOREIGN KEY ("organizacao_id") REFERENCES "public"."organizacoes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "passagens" ADD CONSTRAINT "passagens_unidade_id_unidades_id_fk" FOREIGN KEY ("unidade_id") REFERENCES "public"."unidades"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "passagens" ADD CONSTRAINT "passagens_expediente_id_expedientes_id_fk" FOREIGN KEY ("expediente_id") REFERENCES "public"."expedientes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "passagens" ADD CONSTRAINT "passagens_senha_id_senhas_id_fk" FOREIGN KEY ("senha_id") REFERENCES "public"."senhas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "passagens" ADD CONSTRAINT "passagens_fila_id_filas_id_fk" FOREIGN KEY ("fila_id") REFERENCES "public"."filas"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "passagens" ADD CONSTRAINT "passagens_etapa_id_etapas_id_fk" FOREIGN KEY ("etapa_id") REFERENCES "public"."etapas"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "passagens" ADD CONSTRAINT "passagens_destino_id_destinos_id_fk" FOREIGN KEY ("destino_id") REFERENCES "public"."destinos"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "passagens" ADD CONSTRAINT "passagens_mesa_id_mesas_id_fk" FOREIGN KEY ("mesa_id") REFERENCES "public"."mesas"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "passagens" ADD CONSTRAINT "passagens_atendente_id_atendentes_id_fk" FOREIGN KEY ("atendente_id") REFERENCES "public"."atendentes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "senhas" ADD CONSTRAINT "senhas_organizacao_id_organizacoes_id_fk" FOREIGN KEY ("organizacao_id") REFERENCES "public"."organizacoes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "senhas" ADD CONSTRAINT "senhas_unidade_id_unidades_id_fk" FOREIGN KEY ("unidade_id") REFERENCES "public"."unidades"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "senhas" ADD CONSTRAINT "senhas_expediente_id_expedientes_id_fk" FOREIGN KEY ("expediente_id") REFERENCES "public"."expedientes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "senhas" ADD CONSTRAINT "senhas_fila_id_filas_id_fk" FOREIGN KEY ("fila_id") REFERENCES "public"."filas"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessoes" ADD CONSTRAINT "sessoes_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessoes" ADD CONSTRAINT "sessoes_organizacao_id_organizacoes_id_fk" FOREIGN KEY ("organizacao_id") REFERENCES "public"."organizacoes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "swrr_scopes" ADD CONSTRAINT "swrr_scopes_organizacao_id_organizacoes_id_fk" FOREIGN KEY ("organizacao_id") REFERENCES "public"."organizacoes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "swrr_scopes" ADD CONSTRAINT "swrr_scopes_unidade_id_unidades_id_fk" FOREIGN KEY ("unidade_id") REFERENCES "public"."unidades"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "swrr_scopes" ADD CONSTRAINT "swrr_scopes_expediente_id_expedientes_id_fk" FOREIGN KEY ("expediente_id") REFERENCES "public"."expedientes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unidades" ADD CONSTRAINT "unidades_organizacao_id_organizacoes_id_fk" FOREIGN KEY ("organizacao_id") REFERENCES "public"."organizacoes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usuario_unidades" ADD CONSTRAINT "usuario_unidades_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usuario_unidades" ADD CONSTRAINT "usuario_unidades_unidade_id_unidades_id_fk" FOREIGN KEY ("unidade_id") REFERENCES "public"."unidades"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usuario_unidades" ADD CONSTRAINT "usuario_unidades_organizacao_id_organizacoes_id_fk" FOREIGN KEY ("organizacao_id") REFERENCES "public"."organizacoes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usuarios" ADD CONSTRAINT "usuarios_organizacao_id_organizacoes_id_fk" FOREIGN KEY ("organizacao_id") REFERENCES "public"."organizacoes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_atendentes_unidade_pin_ativo" ON "atendentes" USING btree ("unidade_id","pin_lookup_hmac") WHERE "atendentes"."ativo" = true AND "atendentes"."pin_lookup_hmac" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_atendentes_org_unidade_ativo" ON "atendentes" USING btree ("organizacao_id","unidade_id","ativo");--> statement-breakpoint
CREATE INDEX "idx_auditoria_plataforma_org_seq" ON "auditoria_plataforma" USING btree ("organizacao_alvo_id","seq" DESC);--> statement-breakpoint
CREATE INDEX "idx_chaves_idempotencia_expira_em" ON "chaves_idempotencia" USING btree ("expira_em");--> statement-breakpoint
CREATE INDEX "idx_codigos_pareamento_expira_em" ON "codigos_pareamento" USING btree ("expira_em");--> statement-breakpoint
CREATE INDEX "idx_convites_organizacao_org_expira" ON "convites_organizacao" USING btree ("organizacao_id","expira_em");--> statement-breakpoint
CREATE INDEX "idx_destinos_unidade_etapa" ON "destinos" USING btree ("unidade_id","etapa_id","ativo");--> statement-breakpoint
CREATE INDEX "idx_dispositivo_escopos_dispositivo" ON "dispositivo_escopos" USING btree ("dispositivo_id");--> statement-breakpoint
CREATE INDEX "idx_dispositivos_pareados_unidade_tipo" ON "dispositivos_pareados" USING btree ("unidade_id","tipo","revogado_em");--> statement-breakpoint
CREATE INDEX "idx_etapas_unidade_ordem" ON "etapas" USING btree ("unidade_id","ordem");--> statement-breakpoint
CREATE INDEX "idx_eventos_senha_unidade_exp_seq" ON "eventos_senha" USING btree ("unidade_id","expediente_id","seq" DESC);--> statement-breakpoint
CREATE INDEX "idx_eventos_senha_unidade_criado" ON "eventos_senha" USING btree ("unidade_id","criado_em" DESC);--> statement-breakpoint
CREATE INDEX "idx_eventos_senha_senha_seq" ON "eventos_senha" USING btree ("senha_id","seq");--> statement-breakpoint
CREATE INDEX "idx_expedientes_unidade_status" ON "expedientes" USING btree ("unidade_id","status");--> statement-breakpoint
CREATE INDEX "idx_filas_unidade_ativo" ON "filas" USING btree ("unidade_id","ativo");--> statement-breakpoint
CREATE INDEX "idx_mesa_filas_org_fila" ON "mesa_filas" USING btree ("organizacao_id","fila_id");--> statement-breakpoint
CREATE INDEX "idx_mesas_unidade_etapa_destino" ON "mesas" USING btree ("unidade_id","etapa_id","destino_id","ativo");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_passagens_mesa_ativa" ON "passagens" USING btree ("mesa_id") WHERE "passagens"."estado" = 'em_atendimento';--> statement-breakpoint
CREATE UNIQUE INDEX "uq_passagens_senha_ativa" ON "passagens" USING btree ("senha_id") WHERE "passagens"."estado" IN ('esperando', 'em_atendimento');--> statement-breakpoint
CREATE INDEX "idx_passagens_destino_estado_entrada" ON "passagens" USING btree ("unidade_id","expediente_id","destino_id","estado","entrada_em");--> statement-breakpoint
CREATE INDEX "idx_passagens_fila_estado_entrada" ON "passagens" USING btree ("unidade_id","expediente_id","fila_id","estado","entrada_em");--> statement-breakpoint
CREATE INDEX "idx_passagens_senha_ordem" ON "passagens" USING btree ("senha_id","ordem");--> statement-breakpoint
CREATE INDEX "idx_senhas_unidade_token_expira" ON "senhas" USING btree ("unidade_id","token_expira_em");--> statement-breakpoint
CREATE INDEX "idx_sessoes_usuario_familia" ON "sessoes" USING btree ("usuario_id","familia_id");--> statement-breakpoint
CREATE INDEX "idx_sessoes_expira_em" ON "sessoes" USING btree ("expira_em");--> statement-breakpoint
CREATE INDEX "idx_unidades_organizacao_id" ON "unidades" USING btree ("organizacao_id");--> statement-breakpoint
CREATE INDEX "idx_usuario_unidades_org_unidade" ON "usuario_unidades" USING btree ("organizacao_id","unidade_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_usuarios_email_lower" ON "usuarios" USING btree (lower("email"));--> statement-breakpoint
CREATE INDEX "idx_usuarios_organizacao_id" ON "usuarios" USING btree ("organizacao_id");