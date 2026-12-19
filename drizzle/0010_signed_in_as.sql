-- A session an admin opened as another account (Sign In As): the admin's own session, which it returns to
ALTER TABLE "account"."sessions" ADD COLUMN "signed_in_by_session_id" uuid;--> statement-breakpoint
ALTER TABLE "account"."sessions" ADD CONSTRAINT "sessions_signed_in_by_session_id_fkey" FOREIGN KEY ("signed_in_by_session_id") REFERENCES "account"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sessions_signed_in_by_session_id_idx" ON "account"."sessions" USING btree ("signed_in_by_session_id") WHERE (signed_in_by_session_id IS NOT NULL);
