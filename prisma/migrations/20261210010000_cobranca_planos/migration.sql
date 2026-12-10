BEGIN;

-- CreateEnum
CREATE TYPE "billing_cycle" AS ENUM ('MONTHLY', 'YEARLY');

-- CreateTable
CREATE TABLE "billing_plans" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" TEXT NOT NULL,
    "description" TEXT,
    "value_cents" INTEGER NOT NULL,
    "cycle" "billing_cycle" NOT NULL,
    "method" "billing_method" NOT NULL,
    "commitment_months" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "display_order" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "billing_plans_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "businesses" ADD COLUMN     "billing_plan_id" UUID;

-- AlterTable
ALTER TABLE "billing_subscriptions" ADD COLUMN     "commitment_months" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "cycle" "billing_cycle" NOT NULL DEFAULT 'MONTHLY',
ADD COLUMN     "plan_id" UUID,
ADD COLUMN     "plan_name" TEXT;

-- AddForeignKey
ALTER TABLE "businesses" ADD CONSTRAINT "businesses_billing_plan_id_fkey" FOREIGN KEY ("billing_plan_id") REFERENCES "billing_plans"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_subscriptions" ADD CONSTRAINT "billing_subscriptions_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "billing_plans"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Só no SQL: o que o schema Prisma não expressa.
CREATE UNIQUE INDEX "billing_plans_name_key" ON "billing_plans"(lower("name"));
ALTER TABLE "billing_plans" ADD CONSTRAINT "billing_plans_value_check" CHECK ("value_cents" > 0);
ALTER TABLE "billing_plans" ADD CONSTRAINT "billing_plans_commitment_check" CHECK ("commitment_months" BETWEEN 0 AND 36);
ALTER TABLE "billing_subscriptions" ADD CONSTRAINT "billing_subscriptions_commitment_check" CHECK ("commitment_months" BETWEEN 0 AND 36);

-- Os três planos do site.
INSERT INTO "billing_plans" ("name", "description", "value_cents", "cycle", "method", "commitment_months", "display_order", "updated_at") VALUES
  ('Mensal', 'Sem fidelidade. Cancele quando quiser.', 11900, 'MONTHLY', 'PIX_CARD', 0, 1, CURRENT_TIMESTAMP),
  ('Anual mensal', 'Fidelidade de 12 meses, cobrada todo mês no cartão.', 8900, 'MONTHLY', 'CREDIT_CARD', 12, 2, CURRENT_TIMESTAMP),
  ('Anual à vista', 'Pagamento único por 12 meses.', 89000, 'YEARLY', 'PIX_CARD', 12, 3, CURRENT_TIMESTAMP);

COMMIT;
