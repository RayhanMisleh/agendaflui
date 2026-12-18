import { cache } from 'react'
import type { TenantContext } from '@/server/auth/actor'
import type { Unit } from '@/server/db/generated/client'
import type { TenantClient, TenantTx } from '@/server/db/tenant'
import { audit } from '@/server/domain/audit'
import { enqueueCalendarFor } from '@/server/domain/calendar/queue'
import { formatPhone, normalizeContactPhone } from '@/server/domain/customers/contact'
import { authorize, DomainError, isRecordNotFound, isUniqueViolation, orNotFound, parse, z } from '@/server/domain/errors'
import { definedOnly, isCustomer } from '@/server/domain/input'

type Db = TenantClient | TenantTx

/** Unidade = uma loja física da conta. Conta com 0 ou 1 unidade ativa se comporta como sempre (ver `multiUnit`). */
export type UnitView = {
  id: string
  name: string
  addressLine: string
  city: string
  state: string
  postalCode: string
  /** `01310-100`, ou vazio. */
  postalCodeLabel: string
  phone: string | null
  phoneLabel: string | null
  /** Endereço numa linha só ("Rua X, 10, Curitiba - PR, 80420-000"), pronto para avisos, cartões e mapa. */
  addressLabel: string
  displayOrder: number
  active: boolean
  archived: boolean
}

/** O que os avisos, o agendamento e a ficha mostram da unidade do atendimento. */
export type UnitBrief = {
  id: string
  name: string
  addressLabel: string
  phoneLabel: string | null
}

export type UnitInput = {
  name: string
  addressLine?: string
  city?: string
  state?: string
  postalCode?: string
  phone?: string | null
  active?: boolean
}

const MAX_UNITS = 30

const fields = {
  name: z.string().trim().min(1, 'Informe o nome da unidade.').max(80, 'Use até 80 caracteres.'),
  addressLine: z.string().trim().max(160, 'Use até 160 caracteres.'),
  city: z.string().trim().max(80, 'Use até 80 caracteres.'),
  state: z
    .string()
    .trim()
    .toUpperCase()
    .refine((v) => v === '' || /^[A-Z]{2}$/.test(v), 'Use a sigla do estado, por exemplo PR.'),
  postalCode: z
    .string()
    .transform((v) => v.replace(/\D/g, ''))
    .refine((v) => v === '' || v.length === 8, 'Informe o CEP com 8 números, por exemplo 01310-100.'),
  phone: z
    .string()
    .nullable()
    .transform((v, ctx) => {
      if (v === null || v.trim() === '') return null
      try {
        return normalizeContactPhone(v)
      } catch (e) {
        ctx.addIssue({
          code: 'custom',
          message: e instanceof RangeError ? e.message : 'Informe um telefone válido.',
        })
        return z.NEVER
      }
    }),
  active: z.boolean(),
}

const createSchema = z.object({
  name: fields.name,
  addressLine: fields.addressLine.optional(),
  city: fields.city.optional(),
  state: fields.state.optional(),
  postalCode: fields.postalCode.optional(),
  phone: fields.phone.optional(),
  active: fields.active.optional(),
})
const updateSchema = createSchema.partial()
const idSchema = z.uuid()

function notFound(): DomainError {
  return new DomainError('not_found', 'Unidade não encontrada.')
}

function nameTaken(): DomainError {
  const message = 'Já existe uma unidade com este nome. Use outro nome.'
  return new DomainError('conflict', message, { fields: { name: message } })
}

/** "Rua X, 10, Curitiba - PR, 80420-000": só as partes preenchidas. */
export function unitAddressLabel(u: Pick<Unit, 'addressLine' | 'city' | 'state' | 'postalCode'>): string {
  const cityState = [u.city, u.state].filter((x) => x !== '').join(' - ')
  const cep = u.postalCode.length === 8 ? `${u.postalCode.slice(0, 5)}-${u.postalCode.slice(5)}` : u.postalCode
  return [u.addressLine, cityState, cep].filter((x) => x !== '').join(', ')
}

export function toUnitView(u: Unit): UnitView {
  return {
    id: u.id,
    name: u.name,
    addressLine: u.addressLine,
    city: u.city,
    state: u.state,
    postalCode: u.postalCode,
    postalCodeLabel: u.postalCode.length === 8 ? `${u.postalCode.slice(0, 5)}-${u.postalCode.slice(5)}` : u.postalCode,
    phone: u.phone,
    phoneLabel: u.phone === null ? null : formatPhone(u.phone),
    addressLabel: unitAddressLabel(u),
    displayOrder: u.displayOrder,
    active: u.active,
    archived: u.archivedAt !== null,
  }
}

export function toUnitBrief(u: Unit): UnitBrief {
  return {
    id: u.id,
    name: u.name,
    addressLabel: unitAddressLabel(u),
    phoneLabel: u.phone === null ? null : formatPhone(u.phone),
  }
}

/**
 * As unidades da conta, na ordem de exibição. O cliente e o visitante só recebem as ativas e não arquivadas; a equipe pode pedir
 * também as inativas e as arquivadas.
 */
export async function listUnits(ctx: TenantContext, opts: { includeInactive?: boolean; includeArchived?: boolean } = {}): Promise<UnitView[]> {
  const customer = isCustomer(ctx)
  const rows = await ctx.db.unit.findMany({
    where: {
      ...(customer || !opts.includeInactive ? { active: true } : {}),
      ...(customer || !opts.includeArchived ? { archivedAt: null } : {}),
    },
    orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }, { id: 'asc' }],
  })
  return rows.map(toUnitView)
}

/**
 * Regra única de "várias unidades": a conta tem 2 ou mais unidades ativas e não arquivadas. Com 0 ou 1, nenhum passo, filtro
 * ou texto de unidade aparece e o agendamento fica sem unidade. Lida uma vez por requisição.
 */
export const multiUnit = cache(async (ctx: TenantContext, db: Db = ctx.db): Promise<boolean> => {
  return (await db.unit.count({ where: { active: true, archivedAt: null } })) >= 2
})

/** Franquia (informativo) e todas as unidades não arquivadas (também as inativas), para a tela do dono e do painel dev. */
export async function getUnitSettings(ctx: TenantContext): Promise<{
  isFranchise: boolean
  multi: boolean
  units: UnitView[]
  archived: UnitView[]
}> {
  authorize(ctx, 'manage_settings')
  const business = orNotFound(
    await ctx.db.business.findUnique({
      where: { id: ctx.businessId },
      select: { isFranchise: true },
    }),
    'Conta',
  )
  const units = await listUnits(ctx, { includeInactive: true })
  const archived = (await listUnits(ctx, { includeInactive: true, includeArchived: true })).filter((u) => u.archived)
  return {
    isFranchise: business.isFranchise,
    multi: units.filter((u) => u.active).length >= 2,
    units,
    archived,
  }
}

/** "Sou franqueado": só informativo. Repetir o mesmo valor não grava nem audita. */
export async function setFranchise(ctx: TenantContext, isFranchise: boolean): Promise<void> {
  authorize(ctx, 'manage_settings')
  const value = parse(z.boolean('Informe sim ou não.'), isFranchise)
  await ctx.db.$transaction(async (tx) => {
    const r = await tx.business.updateMany({
      where: { id: ctx.businessId, isFranchise: !value },
      data: { isFranchise: value, version: { increment: 1 } },
    })
    if (r.count === 0) return
    await audit(
      ctx,
      {
        action: 'business.franchise_set',
        targetType: 'business',
        targetId: ctx.businessId,
        metadata: { isFranchise: value },
      },
      tx,
    )
  })
}

async function loadUnit(ctx: TenantContext, id: string): Promise<Unit> {
  if (!idSchema.safeParse(id).success) throw notFound()
  const row = await ctx.db.unit.findUnique({ where: { id } })
  if (!row || (isCustomer(ctx) && (!row.active || row.archivedAt !== null))) throw notFound()
  return row
}

export async function getUnit(ctx: TenantContext, id: string): Promise<UnitView> {
  return toUnitView(await loadUnit(ctx, id))
}

/** Cria a unidade no fim da ordem. Nome repetido (entre as não arquivadas) é `conflict`. */
export async function createUnit(ctx: TenantContext, input: UnitInput): Promise<UnitView> {
  authorize(ctx, 'manage_settings')
  const { name, ...rest } = parse(createSchema, input)
  const data = { name, ...definedOnly(rest) }
  try {
    const row = await ctx.db.$transaction(async (tx) => {
      if ((await tx.unit.count({ where: { archivedAt: null } })) >= MAX_UNITS) {
        throw new DomainError('validation', `Use até ${MAX_UNITS} unidades.`)
      }
      const last = await tx.unit.aggregate({
        where: { archivedAt: null },
        _max: { displayOrder: true },
      })
      const unit = await tx.unit.create({
        data: {
          ...data,
          businessId: ctx.businessId,
          displayOrder: (last._max.displayOrder ?? 0) + 1,
        },
      })
      await audit(
        ctx,
        {
          action: 'unit.created',
          targetType: 'Unit',
          targetId: unit.id,
          metadata: { name: unit.name },
        },
        tx,
      )
      return unit
    })
    return toUnitView(row)
  } catch (err) {
    if (isUniqueViolation(err)) throw nameTaken()
    throw err
  }
}

export async function updateUnit(ctx: TenantContext, id: string, input: Partial<UnitInput>): Promise<UnitView> {
  authorize(ctx, 'manage_settings')
  const data = definedOnly(parse(updateSchema, input))
  const current = await loadUnit(ctx, id)
  if (current.archivedAt !== null) throw new DomainError('conflict', 'Esta unidade está arquivada. Restaure-a antes de alterar.')
  const fieldsChanged = Object.keys(data)
  if (fieldsChanged.length === 0) return toUnitView(current)
  try {
    const row = await ctx.db.$transaction(async (tx) => {
      const unit = await tx.unit.update({ where: { id }, data })
      // Desativada, a unidade sai das escolhas como a arquivada: as ligações dela também saem.
      if (data.active === false) await tx.professionalUnit.deleteMany({ where: { unitId: id } })
      // O nome e o endereço vão no `location` do Google Agenda: reenfileira os atendimentos futuros da unidade.
      if (unitAddressLabel({ ...current, ...data }) !== unitAddressLabel(current) || (data.name !== undefined && data.name !== current.name)) {
        await enqueueCalendarFor(tx, ctx, { unitId: id }, { futureOnly: true })
      }
      await audit(
        ctx,
        {
          action: 'unit.updated',
          targetType: 'Unit',
          targetId: id,
          metadata: { fields: fieldsChanged },
        },
        tx,
      )
      return unit
    })
    return toUnitView(row)
  } catch (err) {
    if (isUniqueViolation(err)) throw nameTaken()
    if (isRecordNotFound(err)) throw notFound()
    throw err
  }
}

/** Arquivar não apaga atendimentos: os futuros continuam válidos; a unidade só some das escolhas. Repetir não faz nada. */
export async function archiveUnit(ctx: TenantContext, id: string): Promise<void> {
  authorize(ctx, 'manage_settings')
  const current = await loadUnit(ctx, id)
  if (current.archivedAt !== null) return
  await ctx.db.$transaction(async (tx) => {
    await tx.unit.update({ where: { id }, data: { archivedAt: ctx.clock() } })
    // Sem a ligação com a unidade arquivada, quem só atendia nela volta a "atende em todas" em vez de sumir das escolhas.
    await tx.professionalUnit.deleteMany({ where: { unitId: id } })
    await audit(ctx, { action: 'unit.archived', targetType: 'Unit', targetId: id }, tx)
  })
}

/** Tira do arquivo e põe no fim da ordem; o nome não pode ter sido tomado por outra unidade. */
export async function restoreUnit(ctx: TenantContext, id: string): Promise<UnitView> {
  authorize(ctx, 'manage_settings')
  const current = await loadUnit(ctx, id)
  if (current.archivedAt === null) return toUnitView(current)
  try {
    const row = await ctx.db.$transaction(async (tx) => {
      const last = await tx.unit.aggregate({
        where: { archivedAt: null },
        _max: { displayOrder: true },
      })
      const unit = await tx.unit.update({
        where: { id },
        data: {
          archivedAt: null,
          displayOrder: (last._max.displayOrder ?? 0) + 1,
        },
      })
      await audit(ctx, { action: 'unit.restored', targetType: 'Unit', targetId: id }, tx)
      return unit
    })
    return toUnitView(row)
  } catch (err) {
    if (isUniqueViolation(err)) throw nameTaken()
    throw err
  }
}

/** A nova ordem: a lista de ids das unidades não arquivadas, na ordem desejada (tem de ser exatamente o conjunto atual). */
export async function reorderUnits(ctx: TenantContext, ids: string[]): Promise<void> {
  authorize(ctx, 'manage_settings')
  const list = parse(z.array(z.uuid('Unidade inválida.')).max(MAX_UNITS), ids)
  await ctx.db.$transaction(async (tx) => {
    const current = await tx.unit.findMany({
      where: { archivedAt: null },
      select: { id: true },
    })
    const same = new Set(list).size === list.length && list.length === current.length && current.every((u) => list.includes(u.id))
    if (!same) throw new DomainError('conflict', 'A lista de unidades mudou. Recarregue a página e tente de novo.', { reason: 'changed' })
    for (const [index, id] of list.entries())
      await tx.unit.update({
        where: { id },
        data: { displayOrder: index + 1 },
      })
    await audit(
      ctx,
      {
        action: 'unit.reordered',
        targetType: 'business',
        targetId: ctx.businessId,
      },
      tx,
    )
  })
}

/**
 * A unidade de uma marcação. Conta de uma unidade só: sempre `null` (o `unitId` enviado é ignorado, para uma tela velha não
 * quebrar). Conta de várias: obrigatória, ativa e da conta; senão `validation` no campo `unitId`.
 */
export async function resolveBookingUnit(ctx: TenantContext, db: Db, unitId: string | null | undefined): Promise<string | null> {
  if (!(await multiUnit(ctx, db))) return null
  const refuse = (message: string) => new DomainError('validation', message, { fields: { unitId: message } })
  if (unitId === null || unitId === undefined) throw refuse('Escolha a unidade.')
  if (!idSchema.safeParse(unitId).success) throw refuse('Escolha uma unidade válida.')
  const unit = await db.unit.findFirst({
    where: { id: unitId, active: true, archivedAt: null },
    select: { id: true },
  })
  if (!unit) throw refuse('Esta unidade não está disponível. Escolha outra.')
  return unit.id
}

/** O profissional atende na unidade? Sem nenhuma unidade ligada, atende em todas. */
export async function professionalServesUnit(db: Db, professionalId: string, unitId: string): Promise<boolean> {
  const links = await db.professionalUnit.findMany({
    where: { professionalId },
    select: { unitId: true },
  })
  return links.length === 0 || links.some((l) => l.unitId === unitId)
}

/** Para filtrar profissionais por unidade em memória: quem não tem unidade ligada atende em todas. */
export async function unitServer(db: Db, unitId: string): Promise<(professionalId: string) => boolean> {
  const links = await db.professionalUnit.findMany({
    select: { professionalId: true, unitId: true },
  })
  const withLinks = new Set(links.map((l) => l.professionalId))
  const here = new Set(links.filter((l) => l.unitId === unitId).map((l) => l.professionalId))
  return (professionalId) => !withLinks.has(professionalId) || here.has(professionalId)
}
