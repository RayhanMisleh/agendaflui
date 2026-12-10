import { ImageUpload } from '@/ui/components'
import { porCodigo } from './params'

/** O que dizer do envio da foto da pessoa, pelo código que a rota devolve em `?foto=`. */
const FOTO: Record<string, { texto: string; ok: boolean }> = {
  ok: { texto: 'Foto atualizada.', ok: true },
  removed: { texto: 'Foto removida.', ok: true },
  no_file: { texto: 'Escolha uma imagem antes de enviar.', ok: false },
  too_large: { texto: 'A foto passa de 8 MB. Escolha um arquivo menor.', ok: false },
  not_an_image: { texto: 'Este arquivo não é uma imagem. Envie JPEG, PNG ou WebP.', ok: false },
  unsupported_format: { texto: 'Este formato não é aceito. Envie JPEG, PNG ou WebP.', ok: false },
  too_many_pixels: { texto: 'A imagem é grande demais. Reduza e envie de novo.', ok: false },
  rate_limited: { texto: 'Foram muitas trocas seguidas. Espere um pouco e tente de novo.', ok: false },
  refused: { texto: 'Não deu para trocar a foto. Tente de novo.', ok: false },
}

/** A pessoa no Mais e em Minha conta: a foto grande no centro, com o envio, e o nome e o e-mail logo abaixo. */
export function FotoDaPessoa({ pessoa, destino, codigo }: { pessoa: { name: string; email: string; avatarUrl: string | null }; destino: string; codigo: string }) {
  return (
    <ImageUpload variant="round" action="/conta/foto" fields={{ destino }} label="Sua foto" name={pessoa.name} src={pessoa.avatarUrl} notice={porCodigo(FOTO, codigo) ?? null}>
      <div className="af-person">
        <p className="af-person__name">{pessoa.name}</p>
        <p className="af-person__email">{pessoa.email}</p>
      </div>
    </ImageUpload>
  )
}
