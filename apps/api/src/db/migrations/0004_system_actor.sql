ALTER TABLE "auditoria_plataforma" ALTER COLUMN "ator_super_admin_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "auditoria_plataforma" ADD COLUMN "ator_sistema_modulo" text;--> statement-breakpoint
ALTER TABLE "auditoria_plataforma" ADD COLUMN "ator_sistema_motivo" text;--> statement-breakpoint
ALTER TABLE "auditoria_plataforma" ADD CONSTRAINT "chk_auditoria_plataforma_ator_unico" CHECK (((("auditoria_plataforma"."ator_super_admin_id" IS NOT NULL)::int + ("auditoria_plataforma"."ator_sistema_modulo" IS NOT NULL)::int) = 1));--> statement-breakpoint
ALTER TABLE "convites_organizacao" ALTER COLUMN "criado_por_usuario_id" DROP NOT NULL;