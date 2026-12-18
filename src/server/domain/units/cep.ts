import type { TenantContext } from "@/server/auth/actor";
import { authorize, DomainError, parse, z } from "@/server/domain/errors";
import { postalCodeSchema } from "@/server/domain/store/addresses";
import { integrations, IntegrationError } from "@/server/integrations";

export type UnitPostalCode = { street: string; city: string; state: string };

/**
 * Rua, cidade e estado de um CEP (ViaCEP) para preencher a unidade. Fora do ar ou CEP que não existe: erro com a mensagem
 * para a pessoa digitar o endereço.
 */
export async function lookupUnitPostalCode(ctx: TenantContext, cep: string): Promise<UnitPostalCode> {
  authorize(ctx, 'manage_settings')
  const postalCode = parse(z.object({ postalCode: postalCodeSchema }), { postalCode: cep }).postalCode
  let found: Awaited<ReturnType<ReturnType<typeof integrations>['postalCodes']['lookup']>>
  try {
    found = await integrations().postalCodes.lookup(postalCode)
  } catch (err) {
    if (err instanceof IntegrationError) throw new DomainError('conflict', 'Não deu para buscar o CEP agora. Preencha o endereço.')
    throw err
  }
  if (found === null) throw new DomainError('not_found', 'CEP não encontrado. Confira os números ou preencha o endereço.')
  return { street: found.street, city: found.city, state: found.state }
}
