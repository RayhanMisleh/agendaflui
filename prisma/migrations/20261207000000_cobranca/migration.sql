BEGIN;

-- CreateEnum
CREATE TYPE "asaas_environment" AS ENUM ('SANDBOX', 'PRODUCTION');

-- CreateEnum
CREATE TYPE "asaas_webhook_status" AS ENUM ('DISCONNECTED', 'ACTIVE', 'INTERRUPTED', 'ERROR');

-- CreateEnum
CREATE TYPE "billing_method" AS ENUM ('PIX', 'BOLETO', 'PIX_BOLETO');

-- CreateEnum
CREATE TYPE "billing_subscription_status" AS ENUM ('CREATING', 'ACTIVE', 'CANCELED', 'CANCEL_FAILED');

-- CreateEnum
CREATE TYPE "billing_payment_status" AS ENUM ('PENDING', 'OVERDUE', 'IN_ANALYSIS', 'REFUSED', 'CONFIRMED', 'RECEIVED', 'RECEIVED_IN_CASH', 'PARTIALLY_REFUNDED', 'CHARGEBACK', 'REFUNDED', 'CANCELED');

-- CreateEnum
CREATE TYPE "billing_reminder_step" AS ENUM ('BEFORE', 'DUE_TODAY', 'OVERDUE_1', 'OVERDUE_2', 'OVERDUE_3', 'PAID');

-- CreateEnum
CREATE TYPE "billing_reminder_status" AS ENUM ('SENT', 'SKIPPED');

-- CreateEnum
CREATE TYPE "billing_event_source" AS ENUM ('WEBHOOK', 'SYNTHETIC');

-- CreateTable
CREATE TABLE "billing_settings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "environment" "asaas_environment" NOT NULL DEFAULT 'SANDBOX',
    "api_key_enc" TEXT,
    "api_key_last4" VARCHAR(4),
    "account_name" TEXT,
    "pix_key_ok" BOOLEAN NOT NULL DEFAULT false,
    "verified_at" TIMESTAMPTZ(3),
    "webhook_id" TEXT,
    "webhook_token_hash" TEXT,
    "webhook_status" "asaas_webhook_status" NOT NULL DEFAULT 'DISCONNECTED',
    "webhook_error" TEXT,
    "asaas_notifies" BOOLEAN NOT NULL DEFAULT false,
    "default_value_cents" INTEGER,
    "default_due_day" INTEGER,
    "default_method" "billing_method",
    "fine_bp" INTEGER NOT NULL DEFAULT 0,
    "interest_month_bp" INTEGER NOT NULL DEFAULT 0,
    "suspension_review_days" INTEGER NOT NULL DEFAULT 10,
    "payable_window_days" INTEGER NOT NULL DEFAULT 10,
    "reminder_steps" JSONB NOT NULL DEFAULT '[]',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "billing_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing_customers" (
    "business_id" UUID NOT NULL,
    "environment" "asaas_environment" NOT NULL,
    "asaas_customer_id" TEXT NOT NULL,
    "document" TEXT NOT NULL,
    "public_token" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "billing_customers_pkey" PRIMARY KEY ("business_id")
);

-- CreateTable
CREATE TABLE "billing_subscriptions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "business_id" UUID NOT NULL,
    "asaas_subscription_id" TEXT,
    "status" "billing_subscription_status" NOT NULL,
    "value_cents" INTEGER NOT NULL,
    "first_due_date" DATE NOT NULL,
    "method" "billing_method" NOT NULL,
    "fine_bp" INTEGER NOT NULL DEFAULT 0,
    "interest_month_bp" INTEGER NOT NULL DEFAULT 0,
    "reminders_paused" BOOLEAN NOT NULL DEFAULT false,
    "created_by_id" UUID,
    "canceled_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "billing_subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing_payments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "business_id" UUID NOT NULL,
    "subscription_id" UUID NOT NULL,
    "asaas_payment_id" TEXT NOT NULL,
    "due_date" DATE NOT NULL,
    "original_due_date" DATE NOT NULL,
    "value_cents" INTEGER NOT NULL,
    "net_value_cents" INTEGER,
    "status" "billing_payment_status" NOT NULL,
    "billing_type" "billing_method",
    "invoice_url" TEXT,
    "bank_slip_url" TEXT,
    "pix_payload" TEXT,
    "pix_expires_at" TIMESTAMPTZ(3),
    "identification_field" TEXT,
    "paid_at" TIMESTAMPTZ(3),
    "viewed_at" TIMESTAMPTZ(3),
    "state_fetched_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "billing_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "event_id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "received_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMPTZ(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "source" "billing_event_source" NOT NULL DEFAULT 'WEBHOOK',

    CONSTRAINT "billing_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing_reminders" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "payment_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "step" "billing_reminder_step" NOT NULL,
    "status" "billing_reminder_status" NOT NULL,
    "skip_reason" TEXT,
    "admin_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "billing_reminders_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "billing_customers_asaas_customer_id_key" ON "billing_customers"("asaas_customer_id");

-- CreateIndex
CREATE UNIQUE INDEX "billing_customers_public_token_key" ON "billing_customers"("public_token");

-- CreateIndex
CREATE UNIQUE INDEX "billing_subscriptions_asaas_subscription_id_key" ON "billing_subscriptions"("asaas_subscription_id");

-- CreateIndex
CREATE INDEX "billing_subscriptions_business_id_idx" ON "billing_subscriptions"("business_id");

-- CreateIndex
CREATE UNIQUE INDEX "billing_payments_asaas_payment_id_key" ON "billing_payments"("asaas_payment_id");

-- CreateIndex
CREATE INDEX "billing_payments_business_id_due_date_idx" ON "billing_payments"("business_id", "due_date" DESC);

-- CreateIndex
CREATE INDEX "billing_payments_subscription_id_idx" ON "billing_payments"("subscription_id");

-- CreateIndex
CREATE UNIQUE INDEX "billing_events_event_id_key" ON "billing_events"("event_id");

-- CreateIndex
CREATE INDEX "billing_reminders_business_id_idx" ON "billing_reminders"("business_id");

-- CreateIndex
CREATE UNIQUE INDEX "billing_reminders_payment_id_step_key" ON "billing_reminders"("payment_id", "step");

-- AddForeignKey
ALTER TABLE "billing_customers" ADD CONSTRAINT "billing_customers_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_subscriptions" ADD CONSTRAINT "billing_subscriptions_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_subscriptions" ADD CONSTRAINT "billing_subscriptions_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "platform_admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_payments" ADD CONSTRAINT "billing_payments_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_payments" ADD CONSTRAINT "billing_payments_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "billing_subscriptions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_reminders" ADD CONSTRAINT "billing_reminders_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "billing_payments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_reminders" ADD CONSTRAINT "billing_reminders_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_reminders" ADD CONSTRAINT "billing_reminders_admin_id_fkey" FOREIGN KEY ("admin_id") REFERENCES "platform_admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Só no SQL: o que o schema Prisma não expressa.
ALTER TABLE "billing_settings" ADD CONSTRAINT "billing_settings_single_row" CHECK ("id" = 1);
ALTER TABLE "billing_settings" ADD CONSTRAINT "billing_settings_fine_bp_check" CHECK ("fine_bp" BETWEEN 0 AND 200);
ALTER TABLE "billing_settings" ADD CONSTRAINT "billing_settings_interest_month_bp_check" CHECK ("interest_month_bp" BETWEEN 0 AND 100);
ALTER TABLE "billing_settings" ADD CONSTRAINT "billing_settings_default_due_day_check" CHECK ("default_due_day" IS NULL OR "default_due_day" BETWEEN 1 AND 28);
ALTER TABLE "billing_settings" ADD CONSTRAINT "billing_settings_default_value_check" CHECK ("default_value_cents" IS NULL OR "default_value_cents" > 0);
ALTER TABLE "billing_settings" ADD CONSTRAINT "billing_settings_suspension_review_days_check" CHECK ("suspension_review_days" BETWEEN 1 AND 90);
ALTER TABLE "billing_settings" ADD CONSTRAINT "billing_settings_payable_window_days_check" CHECK ("payable_window_days" BETWEEN 0 AND 31);

ALTER TABLE "billing_subscriptions" ADD CONSTRAINT "billing_subscriptions_value_check" CHECK ("value_cents" > 0);
-- Uma assinatura CREATING ou ACTIVE por loja.
CREATE UNIQUE INDEX "billing_subscriptions_one_open_key" ON "billing_subscriptions"("business_id") WHERE "status" IN ('CREATING', 'ACTIVE');

-- Só os meses em aberto entram no índice da conciliação e da régua.
CREATE INDEX "billing_payments_open_due_idx" ON "billing_payments"("due_date") WHERE "status" IN ('PENDING', 'OVERDUE', 'IN_ANALYSIS', 'REFUSED');

-- Só os eventos ainda não processados entram no índice da caixa de entrada.
CREATE INDEX "billing_events_pending_idx" ON "billing_events"("received_at") WHERE "processed_at" IS NULL;

ALTER TABLE "billing_reminders" ADD CONSTRAINT "billing_reminders_skip_reason_check" CHECK ("skip_reason" IS NULL OR "skip_reason" IN ('superseded', 'manual', 'before_creation'));

-- Novos tipos de execução do agendador.
ALTER TABLE "scheduler_runs" DROP CONSTRAINT "scheduler_runs_kind_check";
ALTER TABLE "scheduler_runs" ADD CONSTRAINT "scheduler_runs_kind_check" CHECK ("kind" IN ('notifications', 'cleanup', 'store', 'retention', 'calendar', 'billing', 'billing_daily'));

-- `pagar` passa a ser rota do sistema (/pagar/<código>). Uma loja que já use o nome precisa trocar o slug antes.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "businesses" WHERE "slug" = 'pagar') THEN
    RAISE EXCEPTION 'Há uma loja com o slug pagar: troque o slug antes de migrar.';
  END IF;
END
$$;
ALTER TABLE "businesses" DROP CONSTRAINT "businesses_slug_not_reserved";
ALTER TABLE "businesses" ADD CONSTRAINT "businesses_slug_not_reserved" CHECK ("slug" NOT IN ('entrar', 'sair', 'conta', 'convite', 'cadastro', 'esqueci-a-senha', 'redefinir-senha', 'definir-senha', 'google', 'painel', 'webhooks', 'arquivos', 'brand', 'healthz', 'api', 'dev', 'admin', 'www', 'suporte', 'app', 'ajuda', 'termos', 'privacidade', 'pagar'));

COMMIT;
