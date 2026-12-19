CREATE TABLE "outbox_eventos" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tipo" text NOT NULL,
	"agregado_id" uuid NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"processado_em" timestamp with time zone,
	"tentativas" integer DEFAULT 0 NOT NULL,
	"proxima_tentativa_em" timestamp with time zone DEFAULT now() NOT NULL,
	"reservado_ate" timestamp with time zone,
	"ultimo_erro" text,
	CONSTRAINT "chk_outbox_eventos_tentativas" CHECK ("outbox_eventos"."tentativas" >= 0)
);
--> statement-breakpoint
CREATE INDEX "idx_outbox_eventos_pendentes" ON "outbox_eventos" USING btree ("proxima_tentativa_em","criado_em");