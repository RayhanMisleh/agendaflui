-- Foto do serviço: o arquivo fica em `uploads`; apagar o arquivo só zera a coluna.
ALTER TABLE "services" ADD COLUMN     "image_upload_id" UUID;

ALTER TABLE "services" ADD CONSTRAINT "services_image_upload_id_fkey" FOREIGN KEY ("image_upload_id") REFERENCES "uploads"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "services" ADD CONSTRAINT "services_image_upload_id_same_business_fkey"
  FOREIGN KEY ("business_id", "image_upload_id") REFERENCES "uploads"("business_id", "id")
  ON DELETE SET NULL ("image_upload_id") ON UPDATE NO ACTION;
