import Form from 'next/form'
import Link from 'next/link'
import { Field, Input, Select, SubmitButton } from '@/ui/components'
import { Search } from 'lucide-react'
import { FORMA_DO_MES, STATUS_DO_MES } from '../contas/[id]/cobranca/rotulos'

export type FiltrosValores = { busca: string; status: string; forma: string; de: string; ate: string }

/** Os filtros da lista de meses, por GET: ficam na URL. A aba e o número clicado no alto (`kpi`) seguem como campos escondidos. */
export function Filtros({ valores, filtro, kpi }: { valores: FiltrosValores; filtro: string; kpi: string }) {
  const aplicado = Object.values(valores).some((v) => v !== '') || kpi !== ''
  return (
    <Form role="search" action="/cobranca" className="af-searchbar">
      <input type="hidden" name="aba" value="mensalidades" />
      {filtro !== '' ? <input type="hidden" name="filtro" value={filtro} /> : null}
      {kpi !== '' ? <input type="hidden" name="kpi" value={kpi} /> : null}
      <div className="af-searchbar__row">
        <label className="af-searchbar__box">
          <span className="af-sr">Buscar mensalidades</span>
          <Search className="af-searchbar__icon" size={18} aria-hidden="true" />
          <Input type="search" name="busca" defaultValue={valores.busca} placeholder="Loja, dono ou e-mail" maxLength={100} autoComplete="off" spellCheck={false} className="af-searchbar__input" />
        </label>
        <SubmitButton variant="secondary" size="md" icon={<Search size={18} />} aria-label="Buscar" className="af-searchbar__go" />
      </div>
      <Field label="Situação" className="af-searchbar__filter">
        <Select name="status" defaultValue={valores.status}>
          <option value="">Todas</option>
          {Object.entries(STATUS_DO_MES).map(([valor, s]) => (
            <option key={valor} value={valor}>
              {s.label}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Forma" className="af-searchbar__filter">
        <Select name="forma" defaultValue={valores.forma}>
          <option value="">Todas</option>
          {Object.entries(FORMA_DO_MES).map(([valor, rotulo]) => (
            <option key={valor} value={valor}>
              {rotulo}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Vencimento de" className="af-searchbar__filter">
        <Input type="date" name="de" defaultValue={valores.de} />
      </Field>
      <Field label="Vencimento até" className="af-searchbar__filter">
        <Input type="date" name="ate" defaultValue={valores.ate} />
      </Field>
      {aplicado ? (
        <Link href={filtro === '' ? '/cobranca?aba=mensalidades' : `/cobranca?aba=mensalidades&filtro=${filtro}`} className="af-searchbar__clear">
          Limpar filtros
        </Link>
      ) : null}
    </Form>
  )
}
