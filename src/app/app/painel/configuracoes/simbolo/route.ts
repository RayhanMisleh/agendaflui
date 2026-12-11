import { requireTenant } from '@/server/auth/guards'
import { receberLogo } from '../../_lib/logo-upload'

/** Símbolo pela seção Aparência: volta a ela com `?simbolo=ok`, `?simbolo=removed` ou `?simbolo=<código>`. */
export async function POST(request: Request): Promise<Response> {
  const ctx = await requireTenant()
  return receberLogo(ctx, request, (codigo) => `/painel/configuracoes?secao=aparencia&simbolo=${codigo}`, 'symbol')
}
