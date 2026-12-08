import Link from 'next/link'
import { Carrossel } from '@/ui/components'

type Banner = { id: string; title: string; imageUrl: string; linkUrl: string | null }

/** O mesmo formato de caminho que o painel aceita para o link do banner (`/loja`, `/premios`, `/<slug>/horarios`...). */
const ROTA = /^\/[a-z0-9][a-z0-9/_-]*$/

/**
 * O link do banner. `https://` abre fora, em nova aba. Um caminho vale dentro DESTA loja: o painel grava o caminho da loja
 * ("/servicos", "/loja"), que aqui ganha o endereço dela (`/<slug>/loja`); quem já escreveu `/<slug>/...` fica como está.
 * Qualquer outra coisa (outro esquema, barra dupla, consulta) vira banner sem link.
 */
export function linkSeguro(slug: string, url: string | null): { href: string; externo: boolean } | null {
  if (url === null) return null
  if (/^https:\/\//i.test(url)) {
    try {
      const u = new URL(url)
      return u.protocol === 'https:' && u.hostname !== '' && !/\s/.test(url) ? { href: url, externo: true } : null
    } catch {
      return null
    }
  }
  if (!ROTA.test(url) || url.includes('//')) return null
  const base = `/${slug}`
  return { href: url === base || url.startsWith(`${base}/`) ? url : `${base}${url}`, externo: false }
}

/**
 * Os banners da loja: carrossel da largura da tela, 16:9, com pontos e avanço sozinho a cada 5 s (só para quem não pediu
 * menos movimento; para ao tocar, rolar, passar o mouse ou com a aba oculta). Sem banner, nada é desenhado.
 */
export function Banners({ slug, banners }: { slug: string; banners: Banner[] }) {
  if (banners.length === 0) return null
  return (
    <Carrossel
      label="Novidades da loja"
      variant="banner"
      dots
      autoplay={5000}
      items={banners.map((b) => {
        const link = linkSeguro(slug, b.linkUrl)
        // eslint-disable-next-line @next/next/no-img-element -- a imagem vem do armazenamento da conta; sem otimização aqui
        const img = <img src={b.imageUrl} alt={b.title} className="af-cl-banner__img" loading="lazy" draggable={false} />
        return {
          key: b.id,
          label: b.title,
          content: link ? (
            link.externo ? (
              <a href={link.href} className="af-cl-banner" target="_blank" rel="noopener noreferrer">
                {img}
              </a>
            ) : (
              <Link href={link.href} className="af-cl-banner">
                {img}
              </Link>
            )
          ) : (
            <span className="af-cl-banner">{img}</span>
          ),
        }
      })}
    />
  )
}
