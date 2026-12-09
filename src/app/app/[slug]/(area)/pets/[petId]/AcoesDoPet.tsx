'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Archive } from 'lucide-react'
import { Button, ConfirmDialog, useToast } from '@/ui/components'
import type { EstadoCliente } from '../../../_lib/estado'
import { arquivarPet } from '../actions'

const VAZIO = { ok: false, message: null, fields: {} }

/** O texto da confirmação: arquivar não desmarca os horários do pet, então a pessoa fica sabendo antes. */
function avisoDeArquivar(name: string, horarios: number): string {
  const base = 'Ele some do Agendar; o histórico fica.'
  if (horarios <= 0) return base
  const marcados = horarios === 1 ? '1 horário marcado, que continua marcado' : `${horarios} horários marcados, que continuam marcados`
  return `${base} ${name} tem ${marcados}. Para desmarcar, cancele em Horários.`
}

/**
 * Arquivar tira o pet do Agendar e guarda o histórico; volta à lista com o aviso. `horarios`: quantos horários do pet ainda
 * estão marcados (continuam depois de arquivar).
 */
export function AcoesDoPet({ slug, petId, name, horarios }: { slug: string; petId: string; name: string; horarios: number }) {
  const router = useRouter()
  const avisar = useToast()
  const [aberto, setAberto] = useState(false)
  return (
    <>
      <Button variant="ghost" icon={<Archive size={16} />} onClick={() => setAberto(true)}>
        Arquivar pet
      </Button>
      <ConfirmDialog
        open={aberto}
        onClose={() => setAberto(false)}
        title={`Arquivar ${name}?`}
        description={avisoDeArquivar(name, horarios)}
        confirmLabel="Arquivar pet"
        initialState={VAZIO}
        hidden={{ petId }}
        action={async (prev, fd) => {
          const r = await arquivarPet(slug, prev as EstadoCliente, fd)
          if (r.ok) {
            avisar({ tone: 'success', message: r.message ?? `${name} arquivado.` })
            router.push(`/${slug}/pets`)
          }
          return r
        }}
      />
    </>
  )
}
