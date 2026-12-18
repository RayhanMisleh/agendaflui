import type { Metadata } from 'next'
import { can } from '@/server/auth/capabilities'
import { requireTenant } from '@/server/auth/guards'
import { getNicheSettings } from '@/server/domain/settings/niche-settings'
import { getBusinessAppearance, getBusinessProfile } from '@/server/domain/settings/business-profile'
import { listClosuresFor } from '@/server/domain/settings/closures'
import { getNotificationSettingsView } from '@/server/domain/settings/notification-settings'
import { getSchedulingRules, RULE_LIMITS, SLOT_STEPS } from '@/server/domain/settings/scheduling-rules'
import { getUnitSettings } from '@/server/domain/units/units'
import { addDays, todayIn } from '@/server/time'
import { Card, EmptyHint, ImageUpload, LinkButton, NavTabs } from '@/ui/components'
import { labelOf, SIDEBAR_FIELD_LABEL, SIDEBAR_OPTIONS } from '@/shared/theme/labels'
import { tiposDeAviso } from '@/app/_lib/avisos'
import { porCodigo, um } from '@/app/_lib/params'
import { DICA_DO_SIMBOLO, LOGO, SIMBOLO, dicaDaLogo } from '../_lib/logo-mensagens'
import { ShellPage } from '@/ui/shells'
import { UnidadesEditor } from '@/app/_lib/UnidadesEditor'
import { arquivarUnidade, consultarCepDaUnidade, criarUnidade, moverUnidade, restaurarUnidade, salvarFranquia, salvarUnidade } from './actions'
import { AnimaisForm, AvisosForm, CoresForm, FechamentoForm, FechamentosLista, NegocioForm, RegrasForm } from './Formularios'

export const metadata: Metadata = { title: 'Configurações | Agenda Flui' }

type Secao = 'negocio' | 'aparencia' | 'agenda' | 'unidades' | 'animais' | 'fechamentos' | 'avisos' | 'perfil'

const caixa = (v: boolean): string => (v ? 'on' : '')

export default async function ConfiguracoesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireTenant()
  const q = await searchParams
  const donoDaConta = can(ctx.actor, 'manage_account')
  const gerencia = can(ctx.actor, 'manage_settings')

  const nicho = gerencia ? await getNicheSettings(ctx) : null
  const secoes: { id: Secao; label: string }[] = [
    ...(donoDaConta ? [{ id: 'negocio' as const, label: 'Negócio' }, { id: 'aparencia' as const, label: 'Aparência' }] : []),
    ...(gerencia
      ? [
          { id: 'agenda' as const, label: 'Agenda' },
          { id: 'unidades' as const, label: 'Unidades' },
          ...(nicho?.niche ? [{ id: 'animais' as const, label: 'Animais' }] : []),
          { id: 'fechamentos' as const, label: 'Fechamentos' },
          { id: 'avisos' as const, label: 'Avisos' },
        ]
      : []),
    { id: 'perfil' as const, label: 'Meu perfil' },
  ]
  const pedida = um(q.secao)
  const secao: Secao = secoes.find((s) => s.id === pedida)?.id ?? secoes[0]?.id ?? 'perfil'
  const titulo = gerencia ? 'Configurações' : 'Meu perfil'

  let corpo
  if (secao === 'negocio') {
    const p = await getBusinessProfile(ctx)
    corpo = (
      <Card as="section" aria-labelledby="cfg-titulo" className="af-settings__section">
        <h2 id="cfg-titulo" className="af-section__title">
          Dados do negócio
        </h2>
        <NegocioForm version={p.version} name={p.name} contactEmail={p.contactEmail ?? ''} contactPhone={p.phoneLabel ?? ''} />
      </Card>
    )
  } else if (secao === 'aparencia') {
    const [a, perfil] = await Promise.all([getBusinessAppearance(ctx), getBusinessProfile(ctx)])
    const logo = porCodigo(LOGO, um(q.logo))
    corpo = (
      <Card as="section" aria-labelledby="cfg-titulo" className="af-settings__section">
        <h2 id="cfg-titulo" className="af-section__title">
          Aparência
        </h2>
        <ImageUpload variant="logo" action="/painel/configuracoes/logo" label="Logo da loja" src={a.logoUrl} notice={logo} hint={dicaDaLogo(a)} />
        <ImageUpload variant="square" action="/painel/configuracoes/simbolo" label="Símbolo" src={a.symbolUrl} notice={porCodigo(SIMBOLO, um(q.simbolo))} hint={DICA_DO_SIMBOLO} />
        <h3 className="af-settings__subtitle">Cores</h3>
        <CoresForm version={a.version} storeName={perfil.name} primary={a.primary} accent={a.accent} material={a.material} logoUrl={a.logoUrl} />
        <dl className="af-settings__readonly">
          <div>
            <dt>{SIDEBAR_FIELD_LABEL}</dt>
            <dd>{labelOf(SIDEBAR_OPTIONS, a.material)}</dd>
          </div>
        </dl>
        <p className="af-section__help">A barra lateral é ajustada pela equipe do Agenda Flui. Para mudar, fale com o suporte.</p>
      </Card>
    )
  } else if (secao === 'agenda') {
    const r = await getSchedulingRules(ctx)
    corpo = (
      <Card as="section" aria-labelledby="cfg-titulo" className="af-settings__section">
        <h2 id="cfg-titulo" className="af-section__title">
          Regras da agenda
        </h2>
        <RegrasForm
          version={r.version}
          grades={SLOT_STEPS}
          limites={RULE_LIMITS}
          valores={{
            slotStepMin: String(r.slotStepMin),
            minLeadMin: String(r.minLeadMin),
            maxAdvanceDays: String(r.maxAdvanceDays),
            customerChangeWindowMin: String(r.customerChangeWindowMin),
            bufferMin: String(r.bufferMin),
            autoConfirm: caixa(r.autoConfirm),
          }}
        />
      </Card>
    )
  } else if (secao === 'unidades') {
    const u = await getUnitSettings(ctx)
    corpo = (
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
          franquia: salvarFranquia,
          criar: criarUnidade,
          salvar: salvarUnidade,
          arquivar: arquivarUnidade,
          mover: moverUnidade,
          restaurar: restaurarUnidade,
          cep: consultarCepDaUnidade,
        }}
      />
    )
  } else if (secao === 'animais' && nicho) {
    corpo = (
      <Card as="section" aria-labelledby="cfg-titulo" className="af-settings__section">
        <h2 id="cfg-titulo" className="af-section__title">
          Animais atendidos
        </h2>
        <p className="af-section__help">Cães são sempre atendidos.</p>
        <AnimaisForm version={nicho.version} servesCats={nicho.options.servesCats} />
      </Card>
    )
  } else if (secao === 'fechamentos') {
    const hoje = todayIn(ctx.timeZone, ctx.clock())
    const lista = await listClosuresFor(ctx, {
      from: hoje,
      to: addDays(hoje, 399),
    })
    corpo = (
      <>
        <Card as="section" aria-labelledby="cfg-titulo" className="af-settings__section">
          <h2 id="cfg-titulo" className="af-section__title">
            Fechamentos
          </h2>
          <p className="af-section__help">Dias em que o negócio não abre. Os agendamentos que já existem nesses dias não são cancelados.</p>
          <FechamentosLista
            fechamentos={lista.map((f) => ({
              id: f.id,
              label: f.label,
              reason: f.reason ?? null,
            }))}
          />
        </Card>
        <Card as="section" aria-labelledby="cfg-novo" className="af-settings__section">
          <h2 id="cfg-novo" className="af-section__title">
            Novo fechamento
          </h2>
          <FechamentoForm hoje={hoje} />
        </Card>
      </>
    )
  } else if (secao === 'avisos') {
    const { settings, version } = await getNotificationSettingsView(ctx)
    const lista = tiposDeAviso()
    const valores: Record<string, string> = {}
    for (const a of lista) {
      const canais = settings[a.kind as keyof typeof settings]
      valores[`${a.kind}__email`] = caixa(canais.email)
    }
    corpo = (
      <Card as="section" aria-labelledby="cfg-titulo" className="af-settings__section">
        <h2 id="cfg-titulo" className="af-section__title">
          Avisos
        </h2>
        <p className="af-section__help">Desmarcar um aviso para de mandar aquele e-mail.</p>
        <AvisosForm version={version} valores={valores} avisos={lista} />
      </Card>
    )
  } else {
    corpo =
      ctx.actor.kind === 'member' ? (
        <Card as="section" aria-labelledby="cfg-titulo" className="af-settings__section">
          <h2 id="cfg-titulo" className="af-section__title">
            Meu perfil
          </h2>
          <p className="af-section__help">Seu nome, telefone, e-mail, senha e o Google ficam em Minha conta.</p>
          <div>
            <LinkButton href="/conta" variant="secondary">
              Abrir Minha conta
            </LinkButton>
          </div>
        </Card>
      ) : (
        <Card as="section" aria-labelledby="cfg-titulo" className="af-settings__section">
          <h2 id="cfg-titulo" className="af-section__title">
            Meu perfil
          </h2>
          <EmptyHint>Em modo suporte não há perfil nem senha para mudar. Eles ficam disponíveis para quem entra com o próprio acesso.</EmptyHint>
        </Card>
      )
  }

  return (
    <ShellPage width="medium" title={titulo}>
      <div className="af-settings">
        {secoes.length > 1 ? (
          <NavTabs
            label="Seções das configurações"
            items={secoes.map((s) => ({
              id: s.id,
              label: s.label,
              href: `/painel/configuracoes?secao=${s.id}`,
              active: secao === s.id,
            }))}
          />
        ) : null}
        {corpo}
      </div>
    </ShellPage>
  )
}
