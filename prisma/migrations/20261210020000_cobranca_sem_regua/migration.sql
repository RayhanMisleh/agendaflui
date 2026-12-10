BEGIN;

-- A régua de avisos saiu, e com ela os padrões da mensalidade (valor e forma agora vêm do plano).
-- DropTable
DROP TABLE "billing_reminders";

-- DropEnum
DROP TYPE "billing_reminder_step";

-- DropEnum
DROP TYPE "billing_reminder_status";

-- AlterTable
ALTER TABLE "billing_settings" DROP COLUMN "default_due_day",
DROP COLUMN "default_method",
DROP COLUMN "default_value_cents",
DROP COLUMN "reminder_steps",
DROP COLUMN "suspension_review_days";

-- AlterTable
ALTER TABLE "billing_subscriptions" DROP COLUMN "reminders_paused";

COMMIT;
