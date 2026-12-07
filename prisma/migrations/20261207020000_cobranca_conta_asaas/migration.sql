-- Identidade estável da conta do Asaas (a carteira): o nome da conta serve só para exibir; a trava de conta compara este id.
ALTER TABLE "billing_settings" ADD COLUMN "asaas_account_id" TEXT;
