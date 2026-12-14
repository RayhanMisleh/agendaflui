import Link from 'next/link'
import { Plus } from 'lucide-react'
import { PetIllustration } from '@/ui/components'
import type { PetDoFluxo } from '../tipos'
import { Bloco } from './Bloco'

/** Para qual pet? Fichas com a foto; gato com gatos desligados aparece desabilitado com o motivo, e "Adicionar pet" abre o quiz e volta à tela de origem. */
export function BlocoPet({ slug, pets, petId, rolar, voltaPara, onEscolher }: { slug: string; pets: PetDoFluxo[]; petId: string | null; rolar: boolean; /** Para onde o quiz do novo pet volta (padrão: o Início). */ voltaPara?: string; onEscolher: (id: string) => void }) {
  return (
    <Bloco id="pet" title="Para qual pet?" rolar={rolar}>
      <div className="af-cl-casc__pets" role="group" aria-label="Pet">
        {pets.map((p) => (
          <button key={p.id} type="button" className="af-cl-face" aria-pressed={petId === p.id} disabled={!p.bookable} onClick={() => onEscolher(p.id)}>
            <span className="af-cl-face__photo" aria-hidden="true">
              {p.photoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element -- a foto vem do armazenamento da conta; sem otimização aqui
                <img src={p.photoUrl} alt="" draggable={false} />
              ) : (
                <PetIllustration variant={p.variant} size={40} />
              )}
            </span>
            <span className="af-cl-face__name">{p.name}</span>
            <span className="af-cl-face__detail">{p.bookable ? (p.rangeLabel ? `${p.typeLabel} · ${p.rangeLabel}` : p.typeLabel) : 'A loja não atende gatos no momento'}</span>
          </button>
        ))}
        <Link href={`/${slug}/boas-vindas?novo=1&volta=${encodeURIComponent(voltaPara ?? `/${slug}`)}`} className="af-cl-face">
          <span className="af-cl-face__photo af-cl-face__photo--add" aria-hidden="true">
            <Plus size={24} />
          </span>
          <span className="af-cl-face__name">Adicionar pet</span>
        </Link>
      </div>
    </Bloco>
  )
}
