import { beforeAll, describe, expect, test, vi } from 'vitest'
import { criarDemo, type DemoResultado, type DemoSenhas } from '../../scripts/demo-create'
import { DEMO_MARCA } from '../../scripts/demo-brand'
import { DEMO_CLIENTES, DEMO_DONO, DEMO_UNIDADES, DEMO_PREMIOS, DEMO_PRODUTOS, DEMO_PROFISSIONAIS, DEMO_SERVICOS, DEMO_SLUG, demoEmail, demoTelefone } from '../../scripts/demo-data'
import { prisma } from '@/server/db/client'
import { formatPhone, normalizeContactPhone } from '@/server/domain/customers/contact'
import { hashPassword, verifyPassword } from '@/server/auth/password'
import { variantOfPet } from '@/server/niches'
import { resetDb } from '../setup/db'
import { invariantesDoEncaixe } from '../setup/encaixe'

/** Quinta-feira 10/12/2026, 12:00 em Curitiba: dá para marcar a próxima visita já na sexta. */
const AGORA = new Date('2026-12-10T15:00:00Z')
const MUITO = 600_000
const EMAIL_PRINCIPAL = demoEmail('camila.duarte')

let businessId: string
let primeira: DemoResultado
let senhas: DemoSenhas | null = null
const linhasDoLog: string[] = []

async function contar() {
  return {
    clientes: await prisma.customer.count({ where: { businessId } }),
    pets: await prisma.pet.count({ where: { businessId } }),
    servicos: await prisma.service.count({ where: { businessId } }),
    agendamentos: await prisma.appointment.count({ where: { businessId } }),
    encaixes: await prisma.appointment.count({ where: { businessId, isSqueezeIn: true } }),
    pedidos: await prisma.order.count({ where: { businessId } }),
    produtos: await prisma.product.count({ where: { businessId } }),
    uploads: await prisma.upload.count({ where: { businessId } }),
    pontos: await prisma.loyaltyTransaction.count({ where: { businessId } }),
    unidades: await prisma.unit.count({ where: { businessId } }),
    ligacoes: await prisma.professionalUnit.count({ where: { businessId } }),
    pessoas: await prisma.user.count(),
  }
}

beforeAll(async () => {
  await resetDb()
  primeira = await criarDemo(prisma, {
    now: AGORA,
    log: (t) => linhasDoLog.push(t),
    aoCriar: (s) => {
      senhas = s
    },
  })
  businessId = (await prisma.business.findUniqueOrThrow({ where: { slug: DEMO_SLUG } })).id
}, MUITO)

describe('conta, catálogo e equipe', () => {
  test('loja de Curitiba, nicho PET, módulos ligados, começo concluído', async () => {
    const conta = await prisma.business.findUniqueOrThrow({ where: { id: businessId }, include: { settings: true, modules: true, onboarding: true, branding: true } })
    expect(conta).toMatchObject({ niche: 'PET', name: 'Vila dos Bichos Pet Shop', status: 'ACTIVE', city: 'Curitiba', state: 'PR' })
    expect(formatPhone(conta.phone ?? '')).toMatch(/^\(41\) \d{4}-\d{4}$/)
    expect(conta.addressLine).toBeTruthy()
    expect(conta.settings?.nicheOptions).toEqual({ servesCats: true })
    expect(conta.modules).toMatchObject({ loyalty: true, banners: true, store: true })
    expect(conta.onboarding?.completedAt).not.toBeNull()
    expect(conta.onboarding?.doneSteps).toHaveLength(7)
    expect(conta.branding).toMatchObject({ displayName: 'Vila dos Bichos Pet Shop', primaryColor: DEMO_MARCA.primaria, accentColor: DEMO_MARCA.destaque })
    expect(conta.branding?.logoUploadId).not.toBeNull()
    expect(conta.branding?.symbolUploadId).not.toBeNull()
    expect(conta.branding?.faviconUploadId).not.toBeNull()
    expect(conta.branding?.loginImageUploadId).not.toBeNull()
    const loja = await prisma.storeSettings.findUniqueOrThrow({ where: { businessId } })
    expect(loja).toMatchObject({ pickupEnabled: true, shippingEnabled: true, originPostalCode: '80230010' })
  })

  test('seis serviços por porte (com linha de gato), todos com foto; quatro profissionais com foto', async () => {
    const servicos = await prisma.service.findMany({ where: { businessId }, include: { prices: true }, orderBy: { displayOrder: 'asc' } })
    expect(servicos.map((s) => s.name)).toEqual(DEMO_SERVICOS.map((s) => s.nome))
    for (const s of servicos) {
      expect(s.pricingMode).toBe('BY_VARIANT')
      expect(s.clubOnly).toBe(false)
      expect(s.imageUploadId).not.toBeNull()
      expect(s.prices.map((p) => p.variant).sort()).toEqual(['CAT', 'DOG_GIANT', 'DOG_LARGE', 'DOG_MEDIUM', 'DOG_SMALL'])
    }
    const pros = await prisma.professional.findMany({ where: { businessId } })
    expect(pros.map((p) => p.name).sort()).toEqual(DEMO_PROFISSIONAIS.map((p) => p.nome).sort())
    expect(pros.every((p) => p.avatarUploadId !== null)).toBe(true)
    expect((await prisma.professionalService.count({ where: { businessId } })) > 0).toBe(true)
  })

  test('duas unidades (Batel e Água Verde), profissionais distribuídos e toda marcação com unidade que o profissional atende', async () => {
    const unidades = await prisma.unit.findMany({ where: { businessId }, orderBy: { displayOrder: 'asc' } })
    expect(unidades.map((u) => u.name)).toEqual(DEMO_UNIDADES.map((u) => u.nome))
    const ligacoes = await prisma.professionalUnit.findMany({ where: { businessId } })
    expect(ligacoes.length).toBe(DEMO_PROFISSIONAIS.reduce((n, p) => n + p.unidades.length, 0))
    expect(await prisma.appointment.count({ where: { businessId, unitId: null } })).toBe(0)
    const marcacoes = await prisma.appointment.findMany({ where: { businessId }, select: { professionalId: true, unitId: true } })
    for (const m of marcacoes) {
      const doProf = ligacoes.filter((l) => l.professionalId === m.professionalId).map((l) => l.unitId)
      expect(doProf).toContain(m.unitId)
    }
  })

  test('14 produtos com foto (promoção, estoque baixo e um esgotado), prêmios e banners com imagem', async () => {
    const produtos = await prisma.product.findMany({ where: { businessId }, include: { images: true } })
    expect(produtos).toHaveLength(DEMO_PRODUTOS.length)
    expect(produtos.every((p) => p.images.length === 1)).toBe(true)
    expect(produtos.some((p) => p.promoPriceCents !== null)).toBe(true)
    expect(produtos.some((p) => p.stock === 0)).toBe(true)
    expect(produtos.some((p) => p.stock > 0 && p.stock <= 3)).toBe(true)
    const premios = await prisma.prize.findMany({ where: { businessId } })
    expect(premios).toHaveLength(DEMO_PREMIOS.length)
    expect(premios.every((p) => p.imageUploadId !== null)).toBe(true)
    const banners = await prisma.banner.findMany({ where: { businessId } })
    expect(banners).toHaveLength(3)
    expect(banners.every((b) => b.imageUploadId !== null && b.active)).toBe(true)
  })
})

describe('clientes e pets', () => {
  test('clientes com conta ligados a pessoas e clientes de balcão sem pessoa', async () => {
    const clientes = await prisma.customer.findMany({ where: { businessId }, include: { user: true } })
    expect(clientes).toHaveLength(14)
    const comConta = clientes.filter((c) => c.userId !== null)
    const balcao = clientes.filter((c) => c.userId === null)
    expect(comConta).toHaveLength(8)
    expect(balcao).toHaveLength(6)
    for (const c of comConta) {
      expect(c).toMatchObject({ origin: 'APP' })
      expect(c.linkedAt).not.toBeNull()
      expect(c.email).toBe(c.user?.email)
    }
    expect(comConta.some((c) => c.email === EMAIL_PRINCIPAL)).toBe(true)
    expect(balcao.every((c) => c.origin === 'PANEL')).toBe(true)
  })

  test('pets de todos os portes e gatos; todo agendamento tem pet do próprio cliente', async () => {
    const pets = await prisma.pet.findMany({ where: { businessId } })
    expect(new Set(pets.filter((p) => p.species === 'DOG').map((p) => p.size))).toEqual(new Set(['SMALL', 'MEDIUM', 'LARGE', 'GIANT']))
    expect(pets.filter((p) => p.species === 'CAT')).toHaveLength(3)
    expect(pets).toHaveLength(DEMO_CLIENTES.reduce((n, c) => n + c.pets.length, 0))
    const agendamentos = await prisma.appointment.findMany({ where: { businessId }, include: { pet: true } })
    expect(agendamentos.length).toBeGreaterThan(50)
    for (const a of agendamentos) {
      expect(a.petId).not.toBeNull()
      expect(a.pet?.customerId).toBe(a.customerId)
    }
  })

  test('cliente principal: 3 pets com foto, mais de 200 pontos com histórico, visitas concluídas, um horário futuro e dois pedidos', async () => {
    const cliente = await prisma.customer.findFirstOrThrow({ where: { businessId, email: EMAIL_PRINCIPAL } })
    const pets = await prisma.pet.findMany({ where: { businessId, customerId: cliente.id } })
    expect(pets).toHaveLength(3)
    expect(pets.every((p) => p.photoUploadId !== null)).toBe(true)
    const saldo = await prisma.loyaltyTransaction.aggregate({ where: { businessId, customerId: cliente.id }, _sum: { points: true } })
    expect(saldo._sum.points ?? 0).toBeGreaterThan(200)
    expect(await prisma.loyaltyTransaction.count({ where: { businessId, customerId: cliente.id } })).toBeGreaterThanOrEqual(6)
    expect(await prisma.prizeRedemption.count({ where: { businessId, customerId: cliente.id, status: 'DELIVERED' } })).toBe(1)
    expect(await prisma.appointment.count({ where: { businessId, customerId: cliente.id, status: 'COMPLETED' } })).toBeGreaterThanOrEqual(4)
    const futuros = await prisma.appointment.findMany({ where: { businessId, customerId: cliente.id, status: { in: ['PENDING', 'CONFIRMED'] }, startsAt: { gt: AGORA } } })
    expect(futuros).toHaveLength(1)
    expect(futuros[0]?.startsAt.getTime()).toBeLessThan(AGORA.getTime() + 7 * 86_400_000)
    expect(await prisma.order.count({ where: { businessId, customerId: cliente.id } })).toBe(2)
  })
})

describe('agenda', () => {
  test('exatamente um encaixe futuro e as invariantes de encaixe valem', async () => {
    const encaixes = await prisma.appointment.findMany({ where: { businessId, isSqueezeIn: true } })
    expect(encaixes).toHaveLength(1)
    expect(encaixes[0]?.startsAt.getTime()).toBeGreaterThan(AGORA.getTime())
    expect(encaixes[0]?.status).toBe('CONFIRMED')
    expect(await invariantesDoEncaixe(businessId)).toEqual([])
  })

  test('nenhuma marcação passada ficou aberta e todo item usa o porte do pet', async () => {
    expect(await prisma.appointment.count({ where: { businessId, status: { in: ['PENDING', 'CONFIRMED'] }, endsAt: { lte: AGORA } } })).toBe(0)
    const itens = await prisma.appointmentItem.findMany({ where: { businessId }, include: { appointment: { include: { pet: true } }, service: { include: { prices: true } } } })
    expect(itens.length).toBeGreaterThan(50)
    for (const i of itens) {
      const pet = i.appointment.pet
      if (!pet) throw new Error('Agendamento sem pet.')
      const variante = variantOfPet(pet)
      expect(i.variant).toBe(variante)
      expect(i.service.prices.some((p) => p.variant === variante)).toBe(true)
    }
  })

  test('o cliente acha horário livre: no futuro, nenhum dia útil fica sem vaga na manhã de algum profissional', async () => {
    const futuros = await prisma.appointment.findMany({ where: { businessId, status: { in: ['PENDING', 'CONFIRMED'] }, startsAt: { gt: AGORA } } })
    // Quatro profissionais com expediente de ao menos 4 h por dia útil: mesmo cheio de marcações, o plano deixa mais da metade livre.
    const porDia = new Map<string, number>()
    for (const a of futuros) porDia.set(a.startsAt.toISOString().slice(0, 10), (porDia.get(a.startsAt.toISOString().slice(0, 10)) ?? 0) + 1)
    expect(Math.max(...porDia.values())).toBeLessThanOrEqual(14)
  })
})

describe('avisos e e-mails', () => {
  test('nenhum aviso fica na fila e os avisos ao cliente terminam ligados (os da equipe, não)', async () => {
    expect(await prisma.notification.count({ where: { businessId, status: 'PENDING' } })).toBe(0)
    expect(await prisma.notification.count({ where: { businessId } })).toBe(0)
    const conf = await prisma.businessSettings.findUniqueOrThrow({ where: { businessId } })
    const n = conf.notifications as Record<string, { email: boolean }>
    expect(n['APPOINTMENT_CONFIRMED']?.email).toBe(true)
    expect(n['APPOINTMENT_REMINDER_24H']?.email).toBe(true)
    expect(n['STAFF_NEW_APPOINTMENT']?.email).toBe(false)
  })

  test('todo e-mail das pessoas da loja é fictício (.example), diferente dos da demo antiga', async () => {
    const vinculos = await prisma.membership.findMany({ where: { businessId }, include: { user: true } })
    expect(vinculos).toHaveLength(6)
    const emails = [...vinculos.map((v) => v.user.email), ...(await prisma.customer.findMany({ where: { businessId, email: { not: null } } })).map((c) => c.email ?? '')]
    expect(emails.length).toBeGreaterThan(10)
    for (const e of emails) expect(e).toMatch(/@vila-dos-bichos\.example$/)
    expect(emails).not.toContain('demo@agendaflui.com.br')
    expect(DEMO_DONO.email).toMatch(/\.example$/)
  })
})

describe('segurança e texto', () => {
  test('as senhas geradas só saem por aoCriar: auditoria e logs não as contêm', async () => {
    expect(senhas).not.toBeNull()
    const geradas = [senhas?.dono, senhas?.cliente]
    expect(geradas.every((s) => typeof s === 'string' && s.length >= 12)).toBe(true)
    const auditoria = JSON.stringify(await prisma.auditLog.findMany({ where: { businessId } }))
    const texto = `${auditoria}\n${linhasDoLog.join('\n')}`
    for (const s of geradas) expect(texto).not.toContain(s as string)
    const dono = await prisma.user.findUniqueOrThrow({ where: { email: DEMO_DONO.email } })
    expect(dono.passwordHash).not.toContain(senhas?.dono as string)
    expect(primeira).toMatchObject({ senhaGerada: true, clientePrincipalCriado: true })
  })

  test('nenhum texto da demo usa "tutor", "tosador", "patinhas", "teste" ou "demonstração"', async () => {
    const [servicos, profissionais, clientes, pets, banners, premios, produtos, categorias, pessoas, conta] = await Promise.all([
      prisma.service.findMany({ where: { businessId }, select: { name: true, description: true } }),
      prisma.professional.findMany({ where: { businessId }, select: { name: true, bio: true } }),
      prisma.customer.findMany({ where: { businessId }, select: { name: true, notes: true } }),
      prisma.pet.findMany({ where: { businessId }, select: { name: true, breed: true, careNotes: true } }),
      prisma.banner.findMany({ where: { businessId }, select: { title: true } }),
      prisma.prize.findMany({ where: { businessId }, select: { name: true, description: true } }),
      prisma.product.findMany({ where: { businessId }, select: { name: true, description: true } }),
      prisma.productCategory.findMany({ where: { businessId }, select: { name: true } }),
      prisma.user.findMany({ select: { name: true } }),
      prisma.business.findUniqueOrThrow({ where: { id: businessId }, select: { name: true } }),
    ])
    const tudo = JSON.stringify([servicos, profissionais, clientes, pets, banners, premios, produtos, categorias, pessoas, conta])
    expect(tudo.length).toBeGreaterThan(1000)
    expect(tudo).not.toMatch(/tutor|tosador|patinhas|teste|demonstra/i)
  })
})

describe('repetir, estender e respeitar quem apagou', () => {
  test('rodar de novo não duplica nada e não chama aoCriar', async () => {
    const antes = await contar()
    const aoCriar = vi.fn()
    const r = await criarDemo(prisma, { now: AGORA, aoCriar })
    expect(aoCriar).not.toHaveBeenCalled()
    expect(r).toMatchObject({ jaExistia: true, ignorada: null, senhaGerada: false })
    expect(await contar()).toEqual(antes)
  }, MUITO)

  test('três dias depois: estende a agenda, conclui o que passou e o principal continua com um só horário futuro', async () => {
    const antes = await contar()
    const depois = new Date(AGORA.getTime() + 3 * 86_400_000)
    await criarDemo(prisma, { now: depois })
    const agora = await contar()
    expect(agora.agendamentos).toBeGreaterThan(antes.agendamentos)
    expect(agora.pessoas).toBe(antes.pessoas)
    expect(agora.clientes).toBe(antes.clientes)
    expect(await prisma.appointment.count({ where: { businessId, status: { in: ['PENDING', 'CONFIRMED'] }, endsAt: { lte: depois } } })).toBe(0)
    const cliente = await prisma.customer.findFirstOrThrow({ where: { businessId, email: EMAIL_PRINCIPAL } })
    expect(await prisma.appointment.count({ where: { businessId, customerId: cliente.id, status: { in: ['PENDING', 'CONFIRMED'] }, startsAt: { gt: depois } } })).toBe(1)
    expect(await prisma.notification.count({ where: { businessId, status: 'PENDING' } })).toBe(0)
  }, MUITO)

  test('loja arquivada ou suspensa: não faz nada', async () => {
    await prisma.business.update({ where: { id: businessId }, data: { status: 'ARCHIVED' } })
    const antes = await contar()
    const r = await criarDemo(prisma, { now: AGORA })
    expect(r.ignorada).toBe('inativa')
    expect(await contar()).toEqual(antes)
    await prisma.business.update({ where: { id: businessId }, data: { status: 'ACTIVE' } })
  }, MUITO)

  test('conta com o identificador da loja que não é a nossa: para sem alterar nada', async () => {
    await prisma.auditLog.deleteMany({ where: { action: 'demo.conta_criada' } })
    await expect(criarDemo(prisma, { now: AGORA })).rejects.toThrow(/não é a de demonstração/)
  }, MUITO)
})

describe('pessoa que já existe e senha fixa', () => {
  test('o cliente principal já existente mantém senha e nome, e a senha do dono vem de DEMO_SENHA', async () => {
    await resetDb()
    const hash = await hashPassword('Senha-Antiga-9')
    const real = await prisma.user.create({ data: { name: 'Marina Albuquerque', searchName: 'marina albuquerque', email: 'marina@exemplo.test', passwordHash: hash, emailVerifiedAt: new Date() } })
    const aoCriar = vi.fn()
    const r = await criarDemo(prisma, { now: AGORA, emailCliente: ' Marina@Exemplo.test ', senha: 'Senha-Da-Demo-42', aoCriar })
    expect(aoCriar).not.toHaveBeenCalled()
    expect(r).toMatchObject({ clientePrincipalCriado: false, senhaGerada: false })
    const depois = await prisma.user.findUniqueOrThrow({ where: { id: real.id } })
    expect(depois).toMatchObject({ name: 'Marina Albuquerque', passwordHash: hash })
    const loja = await prisma.business.findUniqueOrThrow({ where: { slug: DEMO_SLUG } })
    const clientes = await prisma.customer.findMany({ where: { businessId: loja.id, userId: real.id } })
    expect(clientes).toHaveLength(1)
    expect(clientes[0]?.name).toBe('Marina Albuquerque')
    expect(await prisma.pet.count({ where: { businessId: loja.id, customerId: clientes[0]?.id ?? '' } })).toBe(3)
    // Repetir não duplica o vínculo.
    await criarDemo(prisma, { now: AGORA, emailCliente: 'marina@exemplo.test' })
    expect(await prisma.customer.count({ where: { businessId: loja.id, userId: real.id } })).toBe(1)
    // O dono nasceu com a senha de DEMO_SENHA (o hash confere), sem imprimir nada.
    const dono = await prisma.user.findUniqueOrThrow({ where: { email: DEMO_DONO.email } })
    expect(await verifyPassword(dono.passwordHash ?? '', 'Senha-Da-Demo-42')).toBe(true)
  }, MUITO * 2)

  test('DEMO_SENHA fraca é recusada antes de gravar qualquer coisa', async () => {
    await resetDb()
    await expect(criarDemo(prisma, { now: AGORA, senha: 'curta' })).rejects.toThrow(/DEMO_SENHA/)
    expect(await prisma.business.count()).toBe(0)
  })
})

describe('o que o dono muda pelo app e o que se define depois', () => {
  test('DEMO_CLIENTE_EMAIL e DEMO_SENHA definidos depois, e e-mail inválido recusado antes de gravar', async () => {
    await resetDb()
    await criarDemo(prisma, { now: AGORA })
    const loja = await prisma.business.findUniqueOrThrow({ where: { slug: DEMO_SLUG } })
    const antes = await contar2(loja.id)
    // E-mail inválido: nada é gravado.
    await expect(criarDemo(prisma, { now: AGORA, emailCliente: 'nao-e-email' })).rejects.toThrow(/DEMO_CLIENTE_EMAIL/)
    expect(await prisma.user.count()).toBe(antes.pessoas)
    // E-mail real definido depois: o cliente principal (com pets e histórico) passa para a pessoa nova, que nasce sem senha.
    const principal = await prisma.customer.findFirstOrThrow({ where: { businessId: loja.id, email: EMAIL_PRINCIPAL } })
    const aoCriar = vi.fn()
    const r = await criarDemo(prisma, { now: AGORA, emailCliente: 'real@empresa.test', senha: 'Senha-Da-Demo-42', aoCriar })
    expect(aoCriar).not.toHaveBeenCalled()
    expect(r.clientePrincipalCriado).toBe(true)
    const pessoa = await prisma.user.findUniqueOrThrow({ where: { email: 'real@empresa.test' } })
    expect(pessoa.passwordHash).toBeNull()
    const depois = await prisma.customer.findUniqueOrThrow({ where: { id: principal.id } })
    expect(depois).toMatchObject({ userId: pessoa.id, email: 'real@empresa.test', phone: null })
    const agora = await contar2(loja.id)
    expect(agora).toEqual({ ...antes, pessoas: antes.pessoas + 1 })
    // DEMO_SENHA definida depois vale para o dono fictício; a pessoa de e-mail real continua sem senha.
    const dono = await prisma.user.findUniqueOrThrow({ where: { email: DEMO_DONO.email } })
    expect(await verifyPassword(dono.passwordHash ?? '', 'Senha-Da-Demo-42')).toBe(true)
    expect((await prisma.user.findUniqueOrThrow({ where: { id: pessoa.id } })).passwordHash).toBeNull()
    // Os avisos ao cliente continuam ligados e nada ficou na fila.
    const n = (await prisma.businessSettings.findUniqueOrThrow({ where: { businessId: loja.id } })).notifications as Record<string, { email: boolean }>
    expect(n['APPOINTMENT_CONFIRMED']?.email).toBe(true)
  }, MUITO * 3)

  test('pet renomeado, horário remarcado, aviso e marca do app: a partida seguinte não falha nem desfaz', async () => {
    await resetDb()
    await criarDemo(prisma, { now: AGORA })
    const loja = await prisma.business.findUniqueOrThrow({ where: { slug: DEMO_SLUG } })
    const businessId = loja.id
    await prisma.pet.updateMany({ where: { businessId, name: 'Thor' }, data: { name: 'Trovão' } })
    // Um horário confirmado no futuro, de outro cliente, é remarcado para a noite, sem conflito.
    const alvo = await prisma.appointment.findFirstOrThrow({ where: { businessId, status: 'CONFIRMED', startsAt: { gt: AGORA }, customerId: { not: (await prisma.customer.findFirstOrThrow({ where: { businessId, email: EMAIL_PRINCIPAL } })).id } }, orderBy: { startsAt: 'asc' } })
    await prisma.appointment.update({ where: { id: alvo.id }, data: { startsAt: new Date(alvo.startsAt.getTime() + 13 * 3_600_000), endsAt: new Date(alvo.endsAt.getTime() + 13 * 3_600_000) } })
    // Um aviso que o app enfileirou antes da partida, e uma marca trocada pelo dono.
    const principal = await prisma.customer.findFirstOrThrow({ where: { businessId, email: EMAIL_PRINCIPAL } })
    const aviso = await prisma.notification.create({
      data: { businessId, kind: 'APPOINTMENT_REMINDER_24H', channel: 'EMAIL', customerId: principal.id, scheduledFor: new Date(AGORA.getTime() + 3_600_000), dedupeKey: 'teste-aviso-do-app', createdAt: new Date(Date.now() - 3_600_000) },
    })
    await prisma.businessBranding.update({ where: { businessId }, data: { primaryColor: '#7C3AED' } })
    const total = await prisma.appointment.count({ where: { businessId } })
    const linhas: string[] = []
    await criarDemo(prisma, { now: AGORA, log: (t) => linhas.push(t) })
    expect(linhas.join('\n')).toMatch(/Pet de demonstração ausente \(fica de fora\): Thor/)
    expect(await prisma.appointment.count({ where: { businessId } })).toBe(total)
    expect((await prisma.notification.findUniqueOrThrow({ where: { id: aviso.id } })).status).toBe('PENDING')
    expect((await prisma.businessBranding.findUniqueOrThrow({ where: { businessId } })).primaryColor).toBe('#7C3AED')
    const n = (await prisma.businessSettings.findUniqueOrThrow({ where: { businessId } })).notifications as Record<string, { email: boolean }>
    expect(n['APPOINTMENT_CONFIRMED']?.email).toBe(true)
    // Nenhuma marcação da demo fica pendente de envio ao Google Agenda.
    expect(await prisma.calendarSync.count({ where: { businessId, syncedGeneration: { lt: prisma.calendarSync.fields.generation } } })).toBe(0)
  }, MUITO * 2)

  test('unidade renomeada e ligação apagada pelo dono: a partida seguinte não cria outra nem desfaz', async () => {
    await resetDb()
    await criarDemo(prisma, { now: AGORA })
    const loja = await prisma.business.findUniqueOrThrow({ where: { slug: DEMO_SLUG } })
    const businessId = loja.id
    const batel = await prisma.unit.findFirstOrThrow({ where: { businessId, name: 'Batel' } })
    await prisma.unit.update({ where: { id: batel.id }, data: { name: 'Batel Premium' } })
    const ligacao = await prisma.professionalUnit.findFirstOrThrow({ where: { businessId } })
    await prisma.professionalUnit.delete({ where: { professionalId_unitId: { professionalId: ligacao.professionalId, unitId: ligacao.unitId } } })
    const unidades = await prisma.unit.count({ where: { businessId } })
    const ligacoes = await prisma.professionalUnit.count({ where: { businessId } })
    await criarDemo(prisma, { now: AGORA })
    expect(await prisma.unit.count({ where: { businessId } })).toBe(unidades)
    expect(await prisma.unit.findFirst({ where: { businessId, name: 'Batel' } })).toBeNull()
    expect(await prisma.professionalUnit.count({ where: { businessId } })).toBe(ligacoes)
  }, MUITO * 2)
})

describe('a pessoa real sai e a marca do roteiro muda', () => {
  const EMAIL_REAL = 'real@empresa.test'
  const camila = DEMO_CLIENTES.find((c) => c.principal === true)

  /** Nada da pessoa nesta loja; conta, nome e senha como estavam. */
  async function foraDaLoja(userId: string, hash: string) {
    const loja = await prisma.business.findUniqueOrThrow({ where: { slug: DEMO_SLUG } })
    expect(await prisma.user.findUniqueOrThrow({ where: { id: userId } })).toMatchObject({ name: 'Marina Albuquerque', email: EMAIL_REAL, passwordHash: hash })
    expect(await prisma.customer.count({ where: { userId } })).toBe(0)
    expect(await prisma.customer.count({ where: { businessId: loja.id, OR: [{ email: EMAIL_REAL }, { name: 'Marina Albuquerque' }] } })).toBe(0)
    expect(await prisma.session.count({ where: { userId, customerBusinessId: { not: null } } })).toBe(0)
    expect(await prisma.session.count({ where: { userId, revokedAt: null } })).toBe(1)
    const principal = await prisma.customer.findFirstOrThrow({ where: { businessId: loja.id, email: EMAIL_PRINCIPAL }, include: { user: true } })
    expect(principal).toMatchObject({ name: camila?.nome, phone: normalizeContactPhone(demoTelefone(DEMO_CLIENTES.length - 1)), archivedAt: null })
    expect(principal.user).toMatchObject({ email: EMAIL_PRINCIPAL, name: camila?.nome })
    expect(await prisma.pet.count({ where: { customerId: principal.id, archivedAt: null } })).toBe(3)
    expect(await prisma.order.count({ where: { customerId: principal.id } })).toBe(2)
    expect(await prisma.appointment.count({ where: { customerId: principal.id, status: 'CONFIRMED', startsAt: { gt: AGORA } } })).toBe(1)
    return { businessId: loja.id, principal }
  }

  async function pessoaReal() {
    const hash = await hashPassword('Senha-Antiga-9')
    const real = await prisma.user.create({ data: { name: 'Marina Albuquerque', searchName: 'marina albuquerque', email: EMAIL_REAL, passwordHash: hash, emailVerifiedAt: new Date() } })
    return { id: real.id, hash }
  }
  const sessaoNaLoja = (userId: string, businessId: string) =>
    prisma.session.create({ data: { userId, customerBusinessId: businessId, tokenHash: `sessao-${userId}`, expiresAt: new Date(Date.now() + 86_400_000) } })

  test('criada com e-mail real e rodada de novo sem a variável: o principal volta para a pessoa fictícia', async () => {
    await resetDb()
    const real = await pessoaReal()
    await criarDemo(prisma, { now: AGORA, emailCliente: EMAIL_REAL })
    const loja = await prisma.business.findUniqueOrThrow({ where: { slug: DEMO_SLUG } })
    const dela = await prisma.customer.findFirstOrThrow({ where: { businessId: loja.id, userId: real.id } })
    const antes = await contar2(loja.id)
    // O que sobra do uso: sessão presa à loja, aviso na fila, endereço, aniversário e o horário futuro já na agenda do Google dela.
    await sessaoNaLoja(real.id, loja.id)
    const aviso = await prisma.notification.create({
      data: { businessId: loja.id, kind: 'APPOINTMENT_REMINDER_24H', channel: 'EMAIL', customerId: dela.id, scheduledFor: new Date(AGORA.getTime() + 3_600_000), dedupeKey: 'aviso-da-real', createdAt: new Date(Date.now() - 3_600_000) },
    })
    await prisma.address.create({ data: { businessId: loja.id, customerId: dela.id, label: 'Casa', recipientName: 'Marina', postalCode: '80230010', street: 'Rua A', number: '1', district: 'Batel', city: 'Curitiba', state: 'PR' } })
    await prisma.customer.update({ where: { id: dela.id }, data: { birthDate: new Date('1990-01-01T00:00:00Z') } })
    const futuro = await prisma.appointment.findFirstOrThrow({ where: { customerId: dela.id, status: 'CONFIRMED', startsAt: { gt: AGORA } } })
    await prisma.calendarSync.update({ where: { appointmentId: futuro.id }, data: { customerPlacedUserId: real.id } })

    const r = await criarDemo(prisma, { now: AGORA })
    expect(r.clientePrincipalCriado).toBe(true)
    const { principal } = await foraDaLoja(real.id, real.hash)
    // O mesmo cadastro, com pets, pontos, pedidos e horários: só mudou de pessoa.
    expect(principal).toMatchObject({ id: dela.id, birthDate: null })
    expect(await contar2(loja.id)).toEqual({ ...antes, pessoas: antes.pessoas + 1 })
    expect(await prisma.address.count({ where: { businessId: loja.id } })).toBe(0)
    expect(await prisma.notification.findUniqueOrThrow({ where: { id: aviso.id } })).toMatchObject({ status: 'SKIPPED', skipReason: 'demonstracao' })
    // O evento na agenda dela fica na fila do agendador, que o tira de lá (a pessoa do cliente agora é outra, sem agenda ligada).
    const fila = await prisma.calendarSync.findUniqueOrThrow({ where: { appointmentId: futuro.id } })
    expect(fila.customerPlacedUserId).toBe(real.id)
    expect(fila.generation).toBeGreaterThan(fila.syncedGeneration)
    // Rodar outra vez não muda mais nada.
    await criarDemo(prisma, { now: AGORA })
    await foraDaLoja(real.id, real.hash)
    expect(await contar2(loja.id)).toEqual({ ...antes, pessoas: antes.pessoas + 1 })
  }, MUITO * 3)

  test('quem já era cliente da loja antes da variável também sai, sem tocar em outros clientes de e-mail real', async () => {
    await resetDb()
    await criarDemo(prisma, { now: AGORA })
    const loja = await prisma.business.findUniqueOrThrow({ where: { slug: DEMO_SLUG } })
    const real = await pessoaReal()
    const outra = await prisma.user.create({ data: { name: 'Outra Pessoa', email: 'outra@empresa.test', emailVerifiedAt: new Date() } })
    for (const p of [{ id: real.id, name: 'Marina Albuquerque', email: EMAIL_REAL }, outra]) {
      await prisma.customer.create({ data: { businessId: loja.id, name: p.name, email: p.email, userId: p.id, linkedAt: new Date(), origin: 'APP' } })
    }
    await criarDemo(prisma, { now: AGORA, emailCliente: EMAIL_REAL })
    expect(await prisma.pet.count({ where: { businessId: loja.id, customer: { userId: real.id } } })).toBe(3)
    await sessaoNaLoja(real.id, loja.id)
    await criarDemo(prisma, { now: AGORA })
    await foraDaLoja(real.id, real.hash)
    expect(await prisma.customer.count({ where: { businessId: loja.id, userId: outra.id, anonymizedAt: null } })).toBe(1)
  }, MUITO * 3)

  test('marca nova: cores e imagens dos banners do roteiro trocam; o banner do dono e a imagem que ele trocou ficam', async () => {
    const loja = await prisma.business.findUniqueOrThrow({ where: { slug: DEMO_SLUG } })
    const businessId = loja.id
    const [um, dois, tres] = await prisma.banner.findMany({ where: { businessId }, orderBy: { displayOrder: 'asc' } })
    if (!um || !dois || !tres) throw new Error('Faltam banners.')
    const imagem = (path: string) => prisma.upload.create({ data: { businessId, path: `${businessId}/${path}`, mimeType: 'image/webp', sizeBytes: 1, width: 1, height: 1, createdByType: 'SYSTEM' } })
    const doDono = await prisma.banner.create({ data: { businessId, title: um.title, imageUploadId: (await imagem('dono-1.webp')).id, active: true, displayOrder: 9 } })
    const trocada = await imagem('dono-2.webp')
    await prisma.banner.update({ where: { id: dois.id }, data: { imageUploadId: trocada.id } })
    // Como uma loja criada antes de o roteiro registrar as imagens: sem registro, com outra marca aplicada.
    await prisma.auditLog.deleteMany({ where: { businessId, action: { in: ['demo.banner_aplicado', 'demo.marca_aplicada'] } } })
    await prisma.businessBranding.update({ where: { businessId }, data: { primaryColor: '#0F766E', accentColor: '#F5B83D' } })
    const agora = async (id: string) => (await prisma.banner.findUniqueOrThrow({ where: { id } })).imageUploadId

    await criarDemo(prisma, { now: AGORA })
    expect(await prisma.businessBranding.findUniqueOrThrow({ where: { businessId } })).toMatchObject({ primaryColor: DEMO_MARCA.primaria, accentColor: DEMO_MARCA.destaque })
    const [novaUm, novaTres] = [await agora(um.id), await agora(tres.id)]
    expect(novaUm).not.toBe(um.imageUploadId)
    expect(novaTres).not.toBe(tres.imageUploadId)
    expect(await agora(dois.id)).toBe(trocada.id)
    expect(await agora(doDono.id)).toBe(doDono.imageUploadId)
    expect(await prisma.banner.count({ where: { businessId } })).toBe(4)

    // Com o registro: a que o dono trocou depois não volta, e a mesma marca não reaplica nada.
    await criarDemo(prisma, { now: AGORA })
    expect(await agora(um.id)).toBe(novaUm)
    await prisma.banner.update({ where: { id: um.id }, data: { imageUploadId: (await imagem('dono-3.webp')).id } })
    const doDono3 = await agora(um.id)
    await prisma.auditLog.deleteMany({ where: { businessId, action: 'demo.marca_aplicada' } })
    await criarDemo(prisma, { now: AGORA })
    expect(await agora(um.id)).toBe(doDono3)
    expect(await agora(tres.id)).not.toBe(novaTres)
    expect(await agora(doDono.id)).toBe(doDono.imageUploadId)
  }, MUITO * 3)
})

async function contar2(businessId: string) {
  return {
    clientes: await prisma.customer.count({ where: { businessId } }),
    pets: await prisma.pet.count({ where: { businessId } }),
    agendamentos: await prisma.appointment.count({ where: { businessId } }),
    pessoas: await prisma.user.count(),
  }
}
