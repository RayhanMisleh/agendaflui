import type { Metadata } from 'next'
import { requirePlatformAdmin } from '@/server/auth/guards'
import { listPlans } from '@/server/domain/platform/billing/plans'
import { todayIn } from '@/server/time'
import { RULE_LIMITS, SLOT_STEPS } from '@/server/domain/settings/scheduling-rules'
import { ShellPage } from '@/ui/shells'
import { PLATFORM_TIME_ZONE } from '../../_lib/format'
import { EMPTY_VALUES } from './fields'
import { Wizard } from './Wizard'

export const metadata: Metadata = { title: 'Nova conta | Agenda Flui' }

export default async function NovaContaPage() {
  const admin = await requirePlatformAdmin()
  const planos = await listPlans(admin, { activeOnly: true })
  return (
    <ShellPage width="medium" title="Nova conta">
      <Wizard initial={{ ok: false, message: null, fields: {}, values: EMPTY_VALUES }} grades={SLOT_STEPS} limites={RULE_LIMITS} planos={planos} hoje={todayIn(PLATFORM_TIME_ZONE)} />
    </ShellPage>
  )
}
