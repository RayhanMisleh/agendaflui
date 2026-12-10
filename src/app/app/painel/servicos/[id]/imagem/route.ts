import { requireTenant } from '@/server/auth/guards'
import { removeServiceImage, setServiceImage } from '@/server/domain/catalog/services'
import { receberImagem } from '../../../_lib/imagem'

/** Envia (ou, com `intent=remove`, remove) a foto de um serviço. Só POST, só com sessão do painel. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const ctx = await requireTenant()
  const { id } = await params
  return receberImagem(ctx, request, {
    volta: (codigo) => `/painel/servicos?imagem=${codigo}`,
    salvar: (file) => (file === null ? removeServiceImage(ctx, id) : setServiceImage(ctx, id, file)),
  })
}
