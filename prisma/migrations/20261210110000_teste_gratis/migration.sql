-- Teste grátis da conta: a cobrança começa neste dia (nulo: sem teste).
ALTER TABLE "businesses" ADD COLUMN     "trial_ends_on" DATE;
