import type { Metadata } from 'next'
import { getUnitsAsAdmin } from '@/server/domain/platform/units'
import { UnidadesEditor } from '@/app/_lib/UnidadesEditor'
import { carregarConta } from '../_data'
import { arquivarUnidade, consultarCepDaUnidade, criarUnidade, moverUnidade, salvarFranquia, restaurarUnidade, salvarUnidade } from '../actions'

export const metadata: Metadata = { title: 'Unidades da conta | Agenda Flui' }

export default async function UnidadesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const { admin, conta } = await carregarConta(id)
  const u = await getUnitsAsAdmin(admin, conta.id)
  return (
    <UnidadesEditor
      isFranchise={u.isFranchise}
      units={u.units.map((x) => ({
        id: x.id,
        name: x.name,
        addressLine: x.addressLine,
        city: x.city,
        state: x.state,
        postalCodeLabel: x.postalCodeLabel,
        phoneLabel: x.phoneLabel,
        active: x.active,
      }))}
      arquivadas={u.archived.map((x) => ({
        id: x.id,
        name: x.name,
        addressLabel: x.addressLabel,
      }))}
      acoes={{
        franquia: salvarFranquia.bind(null, conta.id),
        criar: criarUnidade.bind(null, conta.id),
        salvar: salvarUnidade.bind(null, conta.id),
        arquivar: arquivarUnidade.bind(null, conta.id),
        mover: moverUnidade.bind(null, conta.id),
        restaurar: restaurarUnidade.bind(null, conta.id),
        cep: consultarCepDaUnidade.bind(null, conta.id),
      }}
    />
  )
}
