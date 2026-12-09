-- Google Agenda numa agenda própria ("Agenda Flui"): o id da agenda criada no Google da pessoa fica nela e sobrevive a
-- desligar e religar. `calendar_auto_off` marca quem desligou a agenda à mão: o login com Google não a religa sozinho.
ALTER TABLE "users" ADD COLUMN "google_calendar_id" TEXT;
ALTER TABLE "users" ADD COLUMN "calendar_auto_off" BOOLEAN NOT NULL DEFAULT false;
