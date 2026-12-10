-- Valor novo de enum fica numa migração só dele: a seguinte já o usa.
ALTER TYPE "billing_method" ADD VALUE 'CREDIT_CARD';
ALTER TYPE "billing_method" ADD VALUE 'PIX_CARD';
