ALTER TABLE "unidades" ADD CONSTRAINT "uq_unidades_organizacao_slug" UNIQUE("organizacao_id","slug");--> statement-breakpoint
ALTER TABLE "unidades" DROP CONSTRAINT "unidades_slug_unique";