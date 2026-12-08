-- Google Agenda do cliente: a cópia do evento vai para a agenda de quem marcou, se ele ligou a dele. A coluna lembra em qual
-- agenda está a cópia (para apagar de lá quando o horário é cancelado ou a ligação muda).
ALTER TABLE "calendar_syncs" ADD COLUMN "customer_placed_user_id" UUID;
ALTER TABLE "calendar_syncs" ADD CONSTRAINT "calendar_syncs_customer_placed_user_id_fkey" FOREIGN KEY ("customer_placed_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "calendar_syncs_customer_placed_user_id_idx" ON "calendar_syncs"("customer_placed_user_id");
