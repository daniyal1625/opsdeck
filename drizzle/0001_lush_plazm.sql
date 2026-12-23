CREATE TABLE "demo_outbox" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"to_email" text NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "demo_outbox_email_lowercase" CHECK ("demo_outbox"."to_email" = lower("demo_outbox"."to_email"))
);
--> statement-breakpoint
CREATE INDEX "demo_outbox_email_created_idx" ON "demo_outbox" USING btree ("to_email","created_at");