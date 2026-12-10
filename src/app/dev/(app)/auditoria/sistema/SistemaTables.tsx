'use client'
import { useState, useTransition } from 'react'
import { Button, DataList, StatusDot } from '@/ui/components'
import type { DataColumn } from '@/ui/components'
import { Codigo } from '../../_lib/Codigo'
import { estadoInicial } from '../../contas/[id]/forms'
import type { AcaoConta } from '../../contas/[id]/forms'

export type Falha = { chave: string; quando: string; tipo: string; codigo: string; conta: string | null; tentar: AcaoConta | null }
export type Execucao = { chave: string; tipo: string; inicio: string; duracao: string; ok: boolean; resumo: string }
export type TabelaGrande = { nome: string; tamanho: string }

type Resultado = { ok: boolean; message: string }

/**
 * O botão só dispara a ação; a confirmação aparece fora da linha (em `FalhasTable`), porque a linha some da lista assim que o
 * aviso volta à fila e levaria a mensagem junto.
 */
function TentarDeNovo({ acao, aviso, onResultado }: { acao: AcaoConta; aviso: string; onResultado: (r: Resultado | null) => void }) {
  const [pending, start] = useTransition()
  return (
    <Button
      type="button"
      size="sm"
      variant="secondary"
      loading={pending}
      aria-label={`Tentar de novo: ${aviso}`}
      onClick={() => {
        // Nova tentativa: some a mensagem da anterior até haver resposta.
        onResultado(null)
        start(async () => {
          const r = await acao(estadoInicial({}), new FormData())
          onResultado(r.message ? { ok: r.ok, message: r.message } : null)
        })
      }}
    >
      Tentar de novo
    </Button>
  )
}

const COLUNAS_FALHAS = (onResultado: (r: Resultado | null) => void): DataColumn<Falha>[] => [
  { key: 'quando', header: 'Quando', primary: true, nowrap: true, cell: (f) => f.quando },
  { key: 'tipo', header: 'O que falhou', cell: (f) => <Codigo texto={f.tipo} /> },
  { key: 'codigo', header: 'Código', cell: (f) => <Codigo texto={f.codigo} /> },
  { key: 'conta', header: 'Conta', cell: (f) => f.conta ?? 'Sem conta' },
  {
    key: 'acao',
    header: 'Ação',
    nowrap: true,
    cell: (f) =>
      f.tentar ? <TentarDeNovo acao={f.tentar} aviso={`${f.tipo} de ${f.conta ?? 'sem conta'}`} onResultado={onResultado} /> : 'Sem reenvio',
  },
]

export function FalhasTable({ falhas, vazio }: { falhas: Falha[]; vazio: React.ReactNode }) {
  const [resultado, setResultado] = useState<Resultado | null>(null)
  return (
    <>
      <DataList label="Falhas recentes" columns={COLUNAS_FALHAS(setResultado)} rows={falhas} rowKey={(f) => f.chave} empty={vazio} />
      {resultado ? (
        <p role={resultado.ok ? 'status' : 'alert'} className={resultado.ok ? 'af-global__msg af-global__msg--ok' : 'af-global__msg'}>
          {resultado.message}
        </p>
      ) : null}
    </>
  )
}

/** Tabela compacta: uma linha por item, também no celular (a tabela rola dentro do cartão, nunca a página). */
function Compacta({ label, colunas, linhas }: { label: string; colunas: Array<{ chave: string; titulo: string; fim?: boolean; unica?: boolean }>; linhas: Array<{ chave: string; celulas: React.ReactNode[] }> }) {
  return (
    <div className="af-matrix__scroll">
      <table className="af-compact">
        <caption className="af-sr">{label}</caption>
        <thead>
          <tr>
            {colunas.map((c) => (
              <th key={c.chave} scope="col" className={c.fim ? 'af-col--end' : undefined}>
                {c.titulo}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {linhas.map((l) => (
            <tr key={l.chave}>
              {l.celulas.map((c, i) => (
                <td key={colunas[i]?.chave} className={colunas[i]?.fim ? 'af-col--end' : colunas[i]?.unica ? 'af-col--nowrap' : undefined}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function ExecucoesTable({ execucoes, vazio }: { execucoes: Execucao[]; vazio: React.ReactNode }) {
  if (execucoes.length === 0) return <>{vazio}</>
  return (
    <Compacta
      label="Últimas execuções do agendador"
      colunas={[
        { chave: 'tipo', titulo: 'Tarefa e situação' },
        { chave: 'inicio', titulo: 'Início e duração' },
      ]}
      linhas={execucoes.map((e) => ({
        chave: e.chave,
        celulas: [
          <span key="t">
            {e.tipo} <StatusDot tone={e.ok ? 'success' : 'danger'} label={e.ok ? 'Concluída' : 'Falhou'} />
            <small className="af-compact__sub">{e.resumo || 'Sem resumo'}</small>
          </span>,
          <span key="i">
            {e.inicio}
            <small className="af-compact__sub">{e.duracao}</small>
          </span>,
        ],
      }))}
    />
  )
}

export function TabelasTable({ tabelas }: { tabelas: TabelaGrande[] }) {
  return (
    <Compacta
      label="Maiores tabelas do banco"
      colunas={[
        { chave: 'nome', titulo: 'Tabela' },
        { chave: 'tamanho', titulo: 'Tamanho', fim: true },
      ]}
      linhas={tabelas.map((t) => ({ chave: t.nome, celulas: [<code key="n">{t.nome}</code>, t.tamanho] }))}
    />
  )
}
