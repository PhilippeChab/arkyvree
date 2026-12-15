ALTER TABLE "rules"."rulesets" ADD COLUMN "pack_id" uuid;--> statement-breakpoint
ALTER TABLE "rules"."entities" ADD COLUMN "pack_key" uuid;--> statement-breakpoint
CREATE INDEX "rulesets_pack_id_idx" ON "rules"."rulesets" USING btree ("pack_id") WHERE (pack_id IS NOT NULL);--> statement-breakpoint
CREATE UNIQUE INDEX "entities_ruleset_pack_key_unique_idx" ON "rules"."entities" USING btree ("ruleset_id","type","pack_key") WHERE (pack_key IS NOT NULL);