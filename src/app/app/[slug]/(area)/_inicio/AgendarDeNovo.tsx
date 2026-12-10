'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ChevronRight, RotateCw } from 'lucide-react'
import type { RebookSuggestion } from '@/server/domain/scheduling/customer-home'

/** O texto da sugestão: "Banho e Tosa para Thor com Ana" (sem profissional, "com qualquer profissional"). */
export function textoDeNovo(rebook: RebookSuggestion): string {
  const servicos = rebook.serviceNames.join(' e ')
  return `${servicos}${rebook.petName ? ` para ${rebook.petName}` : ''} com ${rebook.professionalName ?? 'qualquer profissional'}`
}

/** Endereço do "De novo": a pré-seleção e um número de pedido (`r`) que muda a cada toque, para a cascata recomeçar mesmo com a pré-seleção igual. */
export function enderecoDeNovo(slug: string, rebook: RebookSuggestion, pedido: number): string {
  return `/${slug}${rebook.query}&r=${String(pedido)}#agendar`
}

/** "De novo": repete o último atendimento (pet, serviços e profissional) com um toque, preenchendo a cascata logo abaixo (a cada toque, do zero). */
export function AgendarDeNovo({ slug, rebook }: { slug: string; rebook: RebookSuggestion }) {
  const texto = textoDeNovo(rebook)
  const router = useRouter()
  return (
    <Link
      href={`/${slug}${rebook.query}#agendar`}
      className="af-cl-again"
      aria-label={`De novo: ${texto}`}
      onClick={(e) => {
        e.preventDefault()
        router.push(enderecoDeNovo(slug, rebook, Date.now()))
      }}
    >
      <span className="af-cl-again__icon" aria-hidden="true">
        <RotateCw size={22} />
      </span>
      <span className="af-cl-again__body">
        <span className="af-cl-again__label">De novo</span>
        <span className="af-cl-again__what">{texto}</span>
      </span>
      <ChevronRight size={22} aria-hidden="true" className="af-cl-again__go" />
    </Link>
  )
}
