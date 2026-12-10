'use client'
import { useActionState, useEffect, useRef, useState } from 'react'
import { Archive, Pause, Play, Trash2 } from 'lucide-react'
import { Button, ConfirmDialog, Dialog, Field, FormErrors, Input, Select } from '@/ui/components'
import type { BusinessStatusKey } from '@/ui/components'
import { estadoInicial } from './forms'
import type { AcaoConta } from './forms'

/** As ações de situação, já com o id da conta ligado no servidor pela página. */
export type AcoesSituacao = { suspender: AcaoConta; reativar: AcaoConta; arquivar: AcaoConta; apagar: AcaoConta }

type Acao = { id: keyof AcoesSituacao; label: string; icon: React.ReactNode; title: string; description: string; danger: boolean }

const ACOES: Record<keyof AcoesSituacao, Acao> = {
  suspender: {
    id: 'suspender',
    label: 'Suspender',
    icon: <Pause size={16} />,
    title: 'Suspender a conta',
    description: 'Ninguém entra na conta enquanto ela estiver suspensa: as sessões abertas caem e a loja para de responder. Os dados ficam guardados.',
    danger: true,
  },
  reativar: {
    id: 'reativar',
    label: 'Reativar',
    icon: <Play size={16} />,
    title: 'Reativar a conta',
    description: 'A conta volta a funcionar e a equipe consegue entrar de novo.',
    danger: false,
  },
  arquivar: {
    id: 'arquivar',
    label: 'Arquivar',
    icon: <Archive size={16} />,
    title: 'Arquivar a conta',
    description:
      'A conta sai das listas e dos números da plataforma, e ninguém entra nela. Se ela tem mensalidade, ela é cancelada no Asaas antes de arquivar; se o Asaas não confirmar, nada muda. Dá para reativar depois.',
    danger: true,
  },
  apagar: {
    id: 'apagar',
    label: 'Apagar de vez',
    icon: <Trash2 size={16} />,
    title: 'Apagar a conta de vez',
    description:
      'Apaga tudo da conta: clientes, pets, equipe, agendamentos, fidelidade, banners, produtos, pedidos, a cobrança e os arquivos (fotos e marca). Quem só tinha vínculo com esta conta perde o cadastro; quem está em outra loja continua. Os eventos já enviados ao Google Agenda ficam. Não tem volta.',
    danger: true,
  },
}

const POR_SITUACAO: Record<BusinessStatusKey, Array<keyof AcoesSituacao>> = {
  ACTIVE: ['suspender', 'arquivar'],
  SUSPENDED: ['reativar', 'arquivar'],
  ARCHIVED: ['reativar', 'apagar'],
}

/** Suspender: pede o motivo (opcional, vai para a auditoria) e o nome da conta. */
function SuspenderDialog({ open, onClose, action, name }: { open: boolean; onClose: () => void; action: AcaoConta; name: string }) {
  const [state, formAction, pending] = useActionState(action, estadoInicial({ confirmName: '', motivoTipo: '', motivoTexto: '' }))
  const [digitado, setDigitado] = useState('')
  const [motivo, setMotivo] = useState('')
  const [detalhe, setDetalhe] = useState('')
  const seletor = useRef<HTMLSelectElement>(null)
  // O React 19 reinicia o formulário depois da ação; o <select> não volta sozinho ao valor controlado.
  useEffect(() => {
    if (seletor.current) seletor.current.value = motivo
  }, [state, motivo])
  return (
    <Dialog open={open} onClose={onClose} title={ACOES.suspender.title}>
      <form action={formAction} className="af-confirm">
        <p className="af-confirm__text">{ACOES.suspender.description}</p>
        <Field label="Motivo" error={state.fields.motivoTipo}>
          <Select ref={seletor} name="motivoTipo" value={motivo} onChange={(e) => setMotivo(e.target.value)}>
            <option value="">Sem motivo</option>
            <option value="atraso">Mensalidade em atraso</option>
            <option value="pedido">Pedido da loja</option>
            <option value="outro">Outro</option>
          </Select>
        </Field>
        <Field label="Detalhe (opcional)" hint="Até 200 caracteres." error={state.fields.motivoTexto}>
          <Input name="motivoTexto" maxLength={200} autoComplete="off" value={detalhe} onChange={(e) => setDetalhe(e.target.value)} />
        </Field>
        <Field label={`Digite ${name} para confirmar`} error={state.fields.confirmName}>
          <Input name="confirmName" value={digitado} onChange={(e) => setDigitado(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} />
        </Field>
        <FormErrors message={Object.keys(state.fields).length > 0 ? null : state.message} fields={{}} />
        <div className="af-confirm__actions">
          <Button variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" variant="danger" disabled={digitado !== name} loading={pending}>
            Suspender
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

/** Suspender, reativar, arquivar e apagar (só a arquivada): cada um abre uma confirmação que exige digitar o nome da conta. */
export function StatusMenu({ acoes, name, status }: { acoes: AcoesSituacao; name: string; status: BusinessStatusKey }) {
  const [aberta, setAberta] = useState<keyof AcoesSituacao | null>(null)
  return (
    <div className="af-statusmenu" role="group" aria-label="Situação da conta">
      {POR_SITUACAO[status].map((id) => {
        const a = ACOES[id]
        if (!a) return null
        return (
          <span key={id}>
            <Button size="sm" variant="secondary" className={a.danger ? 'af-button--perigo' : undefined} icon={a.icon} onClick={() => setAberta(id)}>
              {a.label}
            </Button>
            {id === 'suspender' ? (
              <SuspenderDialog open={aberta === id} onClose={() => setAberta(null)} action={acoes.suspender} name={name} />
            ) : (
              <ConfirmDialog
                open={aberta === id}
                onClose={() => setAberta(null)}
                title={a.title}
                description={a.description}
                action={acoes[id]}
                initialState={estadoInicial({ confirmName: '' })}
                confirmLabel={a.label}
                targetName={name}
              />
            )}
          </span>
        )
      })}
    </div>
  )
}
