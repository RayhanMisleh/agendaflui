import Link from 'next/link'
import { Plus } from 'lucide-react'
import type { PetView } from '@/server/domain/pets/pets'
import { Carrossel, PetIllustration } from '@/ui/components'
import { Secao } from './Secao'

/** Os pets ativos em círculos (foto ou desenho do porte), que levam à ficha, e por último o "Adicionar", que abre o quiz. */
export function SeusPets({ slug, pets }: { slug: string; pets: PetView[] }) {
  return (
    <Secao id="pets" title="Seus pets" more={{ href: `/${slug}/pets`, label: 'Ver todos' }}>
      <Carrossel
        label="Seus pets"
        variant="chip"
        items={[
          ...pets.map((p) => ({
            key: p.id,
            label: p.name,
            content: (
              <Link href={`/${slug}/pets/${p.id}`} className="af-cl-mypets__pet">
                <span className="af-cl-mypets__photo" aria-hidden="true">
                  {p.photoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element -- a foto vem do armazenamento da conta; sem otimização aqui
                    <img src={p.photoUrl} alt="" draggable={false} />
                  ) : (
                    <PetIllustration variant={p.variant} size={40} />
                  )}
                </span>
                <span className="af-cl-mypets__name">{p.name}</span>
              </Link>
            ),
          })),
          {
            key: 'adicionar',
            label: 'Adicionar pet',
            content: (
              <Link href={`/${slug}/boas-vindas?novo=1`} className="af-cl-mypets__pet" aria-label="Adicionar pet">
                <span className="af-cl-mypets__photo af-cl-mypets__photo--add" aria-hidden="true">
                  <Plus size={24} />
                </span>
                <span className="af-cl-mypets__name">Adicionar</span>
              </Link>
            ),
          },
        ]}
      />
    </Secao>
  )
}
