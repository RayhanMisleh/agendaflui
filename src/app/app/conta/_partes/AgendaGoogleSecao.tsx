'use client'
import { useState } from 'react'
import { Button, Card, ConfirmDialog, GoogleButton, StatusDot } from '@/ui/components'
import { desligarAgenda } from '../actions'
import { ESTADO_CONTA } from '../_lib/estado'

type Props = {
  state: 'off' | 'on' | 'revoked'
  /** Google configurado na plataforma: sem isso não dá para ligar. */
  available: boolean
  /** "Atualizada em ..." no fuso da loja; `null` enquanto nada foi enviado. */
  syncedLabel: string | null
  /** O resultado do último retorno do Google (`?google=`), já como componente. */
  aviso?: React.ReactNode
}

/**
 * "Google Agenda": os horários da pessoa (os que ela atende e os que ela marcou como cliente) na agenda "Agenda Flui" que o app cria no Google dela
 * (só enviar). Ligada, desligada ou recusada pelo Google.
 */
export function AgendaGoogleSecao({ state, available, syncedLabel, aviso }: Props) {
  const [aberto, setAberto] = useState(false)
  const ligar = (label: string) => (available ? <GoogleButton enabled fluxo="agenda" label={label} /> : null)
  return (
    <Card as="section" id="agenda" aria-labelledby="conta-agenda" className="af-conta__card">
      <div className="af-conta__head">
        <h2 id="conta-agenda" className="af-section__title">
          Google Agenda
        </h2>
        {state === 'on' ? <StatusDot tone="success" label="Ligada" /> : null}
        {state === 'revoked' ? <StatusDot tone="danger" label="Desligada — ligue de novo" /> : null}
      </div>
      {aviso}
      {state === 'on' ? (
        <>
          <p className="af-conta__muted">{syncedLabel ? `Atualizada em ${syncedLabel}.` : 'Enviando seus horários…'}</p>
          <p className="af-conta__muted">Seus horários estão na agenda “Agenda Flui” do seu Google Agenda e acompanham remarcações e cancelamentos.</p>
          <div className="af-conta__actions">
            <Button variant="secondary" onClick={() => setAberto(true)}>
              Desligar
            </Button>
          </div>
          <ConfirmDialog
            open={aberto}
            onClose={() => setAberto(false)}
            title="Desligar a agenda?"
            description="Os eventos já enviados ficam na agenda “Agenda Flui” do seu Google."
            action={desligarAgenda}
            initialState={ESTADO_CONTA}
            confirmLabel="Desligar"
          />
        </>
      ) : state === 'revoked' ? (
        <>
          <p className="af-conta__muted">O Google recusou o acesso. Ligue de novo para voltar a enviar.</p>
          {ligar('Ligar de novo')}
        </>
      ) : (
        <>
          <p className="af-conta__muted">Seus horários aparecem numa agenda “Agenda Flui” no seu Google Agenda e acompanham remarcações e cancelamentos.</p>
          {!available ? (
            <p className="af-conta__muted">A agenda do Google não está disponível agora.</p>
          ) : (
            ligar('Ligar Google Agenda')
          )}
        </>
      )}
    </Card>
  )
}
