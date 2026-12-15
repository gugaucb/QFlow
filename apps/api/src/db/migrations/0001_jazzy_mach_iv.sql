ALTER TABLE "unidades" ADD COLUMN "horarios_funcionamento" jsonb;--> statement-breakpoint
ALTER TABLE "unidades" ADD COLUMN "abertura_emergencial" boolean DEFAULT false NOT NULL;