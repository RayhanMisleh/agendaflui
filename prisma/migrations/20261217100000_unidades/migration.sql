-- Unidades: várias lojas físicas numa conta (tabelas de conta, FKs compostas com business_id).

-- AlterEnum
ALTER TYPE "onboarding_step" ADD VALUE 'UNITS';

-- AlterTable
ALTER TABLE "businesses" ADD COLUMN     "is_franchise" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "appointments" ADD COLUMN     "unit_id" UUID;

-- CreateTable
CREATE TABLE "units" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "business_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "address_line" TEXT NOT NULL DEFAULT '',
    "city" TEXT NOT NULL DEFAULT '',
    "state" TEXT NOT NULL DEFAULT '',
    "postal_code" TEXT NOT NULL DEFAULT '',
    "phone" TEXT,
    "display_order" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "units_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "professional_units" (
    "business_id" UUID NOT NULL,
    "professional_id" UUID NOT NULL,
    "unit_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "professional_units_pkey" PRIMARY KEY ("professional_id","unit_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "units_business_id_id_key" ON "units"("business_id", "id");

-- CreateIndex
CREATE INDEX "professional_units_business_id_unit_id_idx" ON "professional_units"("business_id", "unit_id");

-- CreateIndex
CREATE INDEX "appointments_business_id_unit_id_starts_at_idx" ON "appointments"("business_id", "unit_id", "starts_at");

-- AddForeignKey
ALTER TABLE "units" ADD CONSTRAINT "units_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "professional_units" ADD CONSTRAINT "professional_units_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "professional_units" ADD CONSTRAINT "professional_units_professional_id_fkey" FOREIGN KEY ("professional_id") REFERENCES "professionals"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "professional_units" ADD CONSTRAINT "professional_units_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "units"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Nome único entre as unidades não arquivadas da conta (sem diferenciar maiúsculas).
CREATE UNIQUE INDEX "units_business_id_name_active_key" ON "units"(business_id, lower("name")) WHERE "archived_at" IS NULL;

-- Toda relação entre tabelas de conta fica dentro da mesma conta.
ALTER TABLE "professional_units" ADD CONSTRAINT "professional_units_professional_id_same_business_fkey"
  FOREIGN KEY ("business_id", "professional_id") REFERENCES "professionals"("business_id", "id")
  ON DELETE CASCADE ON UPDATE NO ACTION;

ALTER TABLE "professional_units" ADD CONSTRAINT "professional_units_unit_id_same_business_fkey"
  FOREIGN KEY ("business_id", "unit_id") REFERENCES "units"("business_id", "id")
  ON DELETE CASCADE ON UPDATE NO ACTION;

-- MATCH SIMPLE deixa unit_id nulo passar (conta de uma unidade e agendamentos antigos).
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_unit_id_same_business_fkey"
  FOREIGN KEY ("business_id", "unit_id") REFERENCES "units"("business_id", "id")
  ON DELETE RESTRICT ON UPDATE NO ACTION;
