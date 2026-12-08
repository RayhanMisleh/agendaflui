import Link from 'next/link'
import { ChevronRight, RotateCw } from 'lucide-react'
import type { RebookSuggestion } from '@/server/domain/scheduling/customer-home'

/** O texto da sugestão: "Banho e Tosa para Thor com Ana" (sem profissional, "com qualquer profissional"). */
export function textoDeNovo(rebook: RebookSuggestion): string {
  const servicos = rebook.serviceNames.join(' e ')
  return `${servicos}${rebook.petName ? ` para ${rebook.petName}` : ''} com ${rebook.professionalName ?? 'qualquer profissional'}`
}

/** "De novo": o primeiro cartão de serviços, que repete o último atendimento (pet, serviços e profissional) com um toque. */
export function AgendarDeNovo({ slug, rebook }: { slug: string; rebook: RebookSuggestion }) {
  const texto = textoDeNovo(rebook)
  return (
    <Link href={`/${slug}/agendar${rebook.query}`} className="af-cl-again" aria-label={`De novo: ${texto}`}>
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
