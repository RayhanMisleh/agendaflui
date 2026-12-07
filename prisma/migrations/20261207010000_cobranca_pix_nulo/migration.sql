-- A conferência da chave PIX pode falhar sem derrubar a conexão: nulo quer dizer "não foi possível conferir".
ALTER TABLE "billing_settings" ALTER COLUMN "pix_key_ok" DROP NOT NULL,
ALTER COLUMN "pix_key_ok" DROP DEFAULT;
