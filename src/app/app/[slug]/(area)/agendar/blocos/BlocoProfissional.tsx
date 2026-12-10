import { Users } from 'lucide-react'
import { Avatar, Carrossel } from '@/ui/components'
import type { ProfissionalDaLista } from '../consultas'
import { Bloco, ConsultaFalhou } from './Bloco'

/** Com quem? Carrossel de rostos, "Qualquer um" primeiro (mais horários livres). */
export function BlocoProfissional({
  lista,
  falha,
  tentar,
  escolhido,
  decidido,
  ocupado,
  rolar,
  onEscolher,
}: {
  lista: ProfissionalDaLista[] | null
  falha: string | null
  tentar: () => void
  escolhido: string | null
  decidido: boolean
  /** A lista na tela é a de antes: uma nova está a caminho. */
  ocupado: boolean
  rolar: boolean
  onEscolher: (id: string | null) => void
}) {
  return (
    <Bloco id="profissional" title="Com quem?" rolar={rolar} perto>
      {falha !== null ? (
        <ConsultaFalhou message={falha} onTentar={tentar} />
      ) : lista === null || lista.length === 0 ? (
        <p className="af-cl-casc__empty" role="status">
          Nenhum profissional faz esses serviços agora. Fale com a loja.
        </p>
      ) : (
        <div aria-busy={ocupado || undefined} className={ocupado ? 'is-busy' : undefined}>
          <Carrossel
            label="Profissionais"
            variant="chip"
            items={[
              {
                key: 'qualquer',
                label: 'Qualquer um',
                content: (
                  <button type="button" className="af-cl-face" aria-pressed={decidido && escolhido === null} onClick={() => onEscolher(null)}>
                    <span className="af-cl-face__photo" aria-hidden="true">
                      <Users size={26} />
                    </span>
                    <span className="af-cl-face__name">Qualquer um</span>
                  </button>
                ),
              },
              ...lista.map((p) => ({
                key: p.id,
                label: p.name,
                content: (
                  <button type="button" className="af-cl-face" aria-pressed={escolhido === p.id} onClick={() => onEscolher(p.id)}>
                    <span className="af-cl-face__photo" aria-hidden="true">
                      <Avatar name={p.name} src={p.avatarUrl} size="lg" />
                    </span>
                    <span className="af-cl-face__name">{p.name}</span>
                  </button>
                ),
              })),
            ]}
          />
        </div>
      )}
    </Bloco>
  )
}
