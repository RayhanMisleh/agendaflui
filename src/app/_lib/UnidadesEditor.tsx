'use client'
import { ArrowDown, ArrowUp, Archive } from 'lucide-react'
import { useState } from 'react'
import { Button, Card, Checkbox, ConfirmDialog, EmptyHint } from '@/ui/components'
import { AcaoDeLinha } from '@/app/app/painel/_lib/AcaoDeLinha'
import { PainelForm } from '@/app/app/painel/_lib/PainelForm'
import type { EstadoPainel } from '@/app/app/painel/_lib/PainelForm'
import { buscaDeCep, ROTULOS_DA_UNIDADE, UnidadeCampos } from './UnidadeCampos'

type Acao = (prev: EstadoPainel, form: FormData) => Promise<EstadoPainel>

export type UnidadeLinha = {
  id: string
  name: string
  addressLine: string
  city: string
  state: string
  postalCodeLabel: string
  phoneLabel: string | null
  active: boolean
}

export type UnidadeArquivada = {
  id: string
  name: string
  addressLabel: string
}

export type AcoesDeUnidades = {
  franquia: Acao
  criar: Acao
  salvar: Acao
  arquivar: Acao
  mover: Acao
  restaurar: Acao
  cep: Acao
}

/** Arquivar pede confirmação: a unidade some das escolhas do cliente (a pessoa pode restaurá-la na lista de arquivadas). */
function ArquivarUnidade({ id, name, acao }: { id: string; name: string; acao: Acao }) {
  const [aberto, setAberto] = useState(false)
  return (
    <>
      <Button variant="ghost" size="sm" icon={<Archive size={16} />} onClick={() => setAberto(true)}>
        Arquivar
      </Button>
      <ConfirmDialog
        open={aberto}
        onClose={() => setAberto(false)}
        title={`Arquivar ${name}?`}
        description="A unidade deixa de aparecer para o cliente e na agenda. Os atendimentos já marcados nela continuam valendo, e quem atendia só nela passa a atender em todas. Você pode restaurá-la depois."
        action={acao}
        initialState={estado({})}
        confirmLabel="Arquivar"
        hidden={{ id }}
      />
    </>
  )
}

const estado = (values: Record<string, string>): EstadoPainel => ({
  ok: false,
  message: null,
  fields: {},
  values,
})

/**
 * A tela de unidades do dono e do painel dev: franquia, uma folha por unidade (editar, subir, descer, arquivar) e o formulário
 * da nova. As ações vêm de fora (cada painel tem as suas, com o mesmo domínio por trás).
 */
export function UnidadesEditor({ isFranchise, units, arquivadas = [], acoes }: { isFranchise: boolean; units: UnidadeLinha[]; arquivadas?: UnidadeArquivada[]; acoes: AcoesDeUnidades }) {
  const ids = units.map((u) => u.id).join(',')
  const buscarCep = buscaDeCep(acoes.cep)
  return (
    <div className="af-units">
      <Card as="section" aria-labelledby="un-franquia" className="af-settings__section">
        <h2 id="un-franquia" className="af-section__title">
          Franquia
        </h2>
        <PainelForm action={acoes.franquia} initial={estado({ isFranchise: isFranchise ? 'on' : '' })} submit="Salvar">
          {(s) => <Checkbox name="isFranchise" label="É uma franquia" defaultChecked={s.values.isFranchise === 'on'} />}
        </PainelForm>
      </Card>
      <Card as="section" aria-labelledby="un-lista" className="af-settings__section">
        <h2 id="un-lista" className="af-section__title">
          Unidades
        </h2>
        <p className="af-section__help">
          Com duas ou mais unidades ativas, o cliente escolhe a unidade ao agendar e a agenda ganha o filtro de unidade. Com uma só, nada muda para o cliente.
        </p>
        {units.length === 0 ? <EmptyHint>Nenhuma unidade cadastrada. A loja funciona como uma só.</EmptyHint> : null}
        <ul className="af-units__list">
          {units.map((u, i) => (
            <li key={u.id} className="af-units__item">
              <h3 className="af-settings__subtitle">{u.name}</h3>
              <PainelForm
                action={acoes.salvar}
                initial={estado({
                  id: u.id,
                  name: u.name,
                  addressLine: u.addressLine,
                  city: u.city,
                  state: u.state,
                  postalCode: u.postalCodeLabel,
                  phone: u.phoneLabel ?? '',
                  active: u.active ? 'on' : '',
                })}
                submit="Salvar unidade"
                labels={ROTULOS_DA_UNIDADE}
              >
                {(s) => (
                  <>
                    <input type="hidden" name="id" value={u.id} />
                    <UnidadeCampos valores={s.values} erros={s.fields} buscarCep={buscarCep} />
                    <Checkbox name="active" label="Disponível para o cliente escolher" defaultChecked={s.values.active === 'on'} />
                  </>
                )}
              </PainelForm>
              <div className="af-units__acoes">
                <AcaoDeLinha action={acoes.mover} campos={{ id: u.id, sentido: 'up', ids }} icon={<ArrowUp size={16} />} ariaLabel={`Subir ${u.name}`} disabled={i === 0} />
                <AcaoDeLinha action={acoes.mover} campos={{ id: u.id, sentido: 'down', ids }} icon={<ArrowDown size={16} />} ariaLabel={`Descer ${u.name}`} disabled={i === units.length - 1} />
                <ArquivarUnidade id={u.id} name={u.name} acao={acoes.arquivar} />
              </div>
            </li>
          ))}
        </ul>
      </Card>
      {arquivadas.length > 0 ? (
        <Card as="section" aria-labelledby="un-arquivadas" className="af-settings__section">
          <h2 id="un-arquivadas" className="af-section__title">
            Unidades arquivadas
          </h2>
          <ul className="af-units__list">
            {arquivadas.map((u) => (
              <li key={u.id} className="af-units__item af-units__item--arquivada">
                <div>
                  <h3 className="af-settings__subtitle">{u.name}</h3>
                  {u.addressLabel !== '' ? <p className="af-section__help">{u.addressLabel}</p> : null}
                </div>
                <AcaoDeLinha action={acoes.restaurar} campos={{ id: u.id }} showOk>
                  Restaurar
                </AcaoDeLinha>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
      <Card as="section" aria-labelledby="un-nova" className="af-settings__section">
        <h2 id="un-nova" className="af-section__title">
          Nova unidade
        </h2>
        <PainelForm key={units.length} action={acoes.criar} initial={estado({})} submit="Adicionar unidade" labels={ROTULOS_DA_UNIDADE}>
          {(s) => <UnidadeCampos valores={s.values} erros={s.fields} buscarCep={buscarCep} />}
        </PainelForm>
      </Card>
    </div>
  )
}
