ALTER TABLE "unidades" ADD COLUMN "locale" text NOT NULL DEFAULT 'pt-BR';--> statement-breakpoint
ALTER TABLE "unidades" ALTER COLUMN "locale" SET DEFAULT 'en';--> statement-breakpoint
ALTER TABLE "unidades" ADD CONSTRAINT "chk_unidades_locale" CHECK ("unidades"."locale" IN ('en', 'pt-BR', 'es', 'zh-CN'));--> statement-breakpoint
ALTER TABLE "usuarios" ADD COLUMN "locale" text;--> statement-breakpoint
ALTER TABLE "usuarios" ADD CONSTRAINT "chk_usuarios_locale" CHECK ("usuarios"."locale" IS NULL OR "usuarios"."locale" IN ('en', 'pt-BR', 'es', 'zh-CN'));--> statement-breakpoint
ALTER TABLE "dispositivos_pareados" ADD COLUMN "locale" text;--> statement-breakpoint
ALTER TABLE "dispositivos_pareados" ADD CONSTRAINT "chk_dispositivos_pareados_locale" CHECK ("dispositivos_pareados"."locale" IS NULL OR "dispositivos_pareados"."locale" IN ('en', 'pt-BR', 'es', 'zh-CN'));
