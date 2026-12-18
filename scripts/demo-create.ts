/**
 * `npm run demo:create`: cria a loja de demonstração "Vila dos Bichos Pet Shop" (identificador `vila-dos-bichos`, Curitiba) no modelo
 * de pet shop: serviços por porte, gatos atendidos, 14 clientes (8 com conta, 6 de balcão) com pets de todos os portes, equipe de
 * quatro profissionais, agenda de 4 semanas atrás a 2 semanas à frente (com um encaixe), fidelidade, banners e loja, tudo com fotos
 * de `scripts/demo-fotos/` e marca própria. O começo do dono já vem concluído. Roda em produção (`INTEGRATIONS_MODE=real`) sem chamar
 * nenhum serviço externo. Com `DEMO_LOJA=1`, `start-production.ts` o roda em segundo plano depois que o servidor sobe.
 *
 * Um cliente é o principal (o último de `DEMO_CLIENTES`): com ele o dono mostra o app. O e-mail dele vem de `DEMO_CLIENTE_EMAIL`, que pode
 * ser definido, trocado ou retirado a qualquer momento: o cliente principal existente passa para a pessoa nova (sem a variável, para a
 * fictícia) e a de antes fica sem nada nesta loja, com a conta intacta. Se a pessoa já existe, ela é reutilizada sem mudar senha nem
 * nome e só ganha o vínculo; se não existe e o e-mail é real, nasce sem senha. As senhas do dono e do
 * cliente fictício (`.example`) vêm de `DEMO_SENHA` (nunca impressa), aplicada também quando só foi definida depois; sem ela, são aleatórias
 * e ninguém as conhece (no terminal, são mostradas uma vez).
 *
 * Pode rodar de novo: não duplica nada, nunca troca a senha de uma pessoa de e-mail real, completa o que faltar e estende a agenda até
 * 2 semanas à frente, concluindo as marcações que já passaram. Uma loja apagada ou arquivada por um admin nunca é recriada. A conta
 * `demo` de bancos antigos nunca é lida nem alterada. Nenhum e-mail sai para os endereços fictícios (`@vila-dos-bichos.example`):
 * o agendador e o envio de e-mails recusam o TLD `.example`.
 *
 * Tudo passa pelas funções de domínio, exceto o que não tem função (marcado "cru" abaixo): negócio, usuários e vínculos
 * (`createBusiness` exige um admin da plataforma ativo e manda e-mail de convite), clientes com conta e a passagem do principal de uma
 * pessoa para outra, a linha de módulos e a marca, as auditorias de marcação e o descarte dos avisos na fila. A trava contra duas instâncias criando juntas é a da sessão
 * `pg_try_advisory_lock` em `main` (como a do portão diário da cobrança, é uma exceção declarada em `AGENTS.md`).
 */
import { createHash, randomBytes } from 'node:crypto'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import type { Actor, TenantContext } from '../src/server/auth/actor'
import type { PrismaClient } from '../src/server/db/generated/client'
import { NotificationKind } from '../src/server/db/generated/enums'
import { hashPassword, passwordSchema, verifyPassword } from '../src/server/auth/password'
import { DomainError } from '../src/server/domain/errors'
import { normalizeContactPhone, searchKey } from '../src/server/domain/customers/contact'
import { addDays, addMinutes, fromIsoInstant, minuteToInstant, todayIn, toIsoInstant } from '../src/server/time'
import { DEMO_MARCA, lerFoto, renderDemoBrandImages } from './demo-brand'
import {
  DEMO_BANNERS,
  DEMO_CATEGORIAS,
  DEMO_CLIENTE_PRINCIPAL,
  DEMO_CLIENTES,
  DEMO_CONTATO,
  DEMO_DONO,
  DEMO_GERENTE,
  DEMO_NOME,
  DEMO_PEDIDOS,
  DEMO_PREMIOS,
  DEMO_PRODUTOS,
  DEMO_PROFISSIONAIS,
  DEMO_RESGATES,
  DEMO_SERVICOS,
  DEMO_SLUG,
  DEMO_UNIDADES,
  demoEmail,
  demoTelefone,
  desfechoDe,
  DIAS_FUTURO,
  diaDeVisita,
  diaDoEncaixe,
  emailDoCliente,
  JANELA_DO_ENCAIXE,
  planejarAgenda,
  pontosDoServico,
  precoDoServico,
  PRINCIPAL_FUTURO,
  PRINCIPAL_HISTORICO,
  PRINCIPAL_PONTOS,
  PRINCIPAL_RESGATE,
  PRINCIPAL_SALDO_MINIMO,
  variantesDoCliente,
  VARIANTES_DE_PRECO,
} from './demo-data'

const ACAO_CRIADA = 'demo.conta_criada'
const ACAO_SECAO = 'demo.secao_concluida'
const ACAO_AGENDA = 'demo.agenda_iniciada'
const ACAO_MARCA = 'demo.marca_aplicada'
const ACAO_PLANO = 'demo.plano_marcado'
const ACAO_PRINCIPAL = 'demo.cliente_principal'
const ACAO_BANNER = 'demo.banner_aplicado'

const EMAIL_VALIDO = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export type DemoResultado = {
  slug: string
  jaExistia: boolean
  /** A loja foi apagada ou está arquivada/suspensa: nada foi feito. */
  ignorada: 'apagada' | 'inativa' | null
  /** A senha do dono foi gerada nesta rodada (sem `DEMO_SENHA`) e entregue a `aoCriar`. */
  senhaGerada: boolean
  donoJaTinhaSenha: boolean
  /** A pessoa do cliente principal nasceu nesta rodada (se ela já existia, a senha dela não mudou). */
  clientePrincipalCriado: boolean
  resumo: Record<string, number>
}

/** As senhas geradas nesta rodada (só quando não veio `DEMO_SENHA`), entregues uma única vez a `aoCriar`. `null` = não houve geração. */
export type DemoSenhas = { dono: string | null; cliente: string | null }

/** Os sete passos do começo do dono, todos feitos: a demonstração já nasce montada. */
const PASSOS_DO_COMECO = ['STORE', 'BRAND', 'ANIMALS', 'SERVICES', 'HOURS', 'TEAM', 'LINK'] as const

async function dominio() {
  const [contexto, clientes, pets, fotoPet, servicos, profissionais, unidades, ligacoes, avatar, horarios, bloqueios, fechamentos, agendamentos, avisos, premios, resgates, ledger, fidelidade, banners, categorias, produtos, pedidos, pagamentos, loja, audit, marca, arquivos] =
    await Promise.all([
      import('../src/server/auth/context'),
      import('../src/server/domain/customers/customers'),
      import('../src/server/domain/pets/pets'),
      import('../src/server/domain/pets/photo'),
      import('../src/server/domain/catalog/services'),
      import('../src/server/domain/team/professionals'),
      import('../src/server/domain/units/units'),
      import('../src/server/domain/units/professional-units'),
      import('../src/server/domain/team/avatar'),
      import('../src/server/domain/team/working-hours'),
      import('../src/server/domain/team/time-blocks'),
      import('../src/server/domain/settings/closures'),
      import('../src/server/domain/scheduling/appointments'),
      import('../src/server/domain/settings/notification-settings'),
      import('../src/server/domain/loyalty/prizes'),
      import('../src/server/domain/loyalty/redemptions'),
      import('../src/server/domain/loyalty/ledger'),
      import('../src/server/domain/loyalty/settings'),
      import('../src/server/domain/banners/banners'),
      import('../src/server/domain/store/categories'),
      import('../src/server/domain/store/products'),
      import('../src/server/domain/store/orders'),
      import('../src/server/domain/store/payments'),
      import('../src/server/domain/store/settings'),
      import('../src/server/domain/audit'),
      import('../src/server/domain/platform/brand-image'),
      import('../src/server/storage/images'),
    ])
  return { contexto, clientes, pets, fotoPet, servicos, profissionais, unidades, ligacoes, avatar, horarios, bloqueios, fechamentos, agendamentos, avisos, premios, resgates, ledger, fidelidade, banners, categorias, produtos, pedidos, pagamentos, loja, audit, marca, arquivos }
}

function senhaAleatoria(): string {
  return randomBytes(18).toString('base64url')
}

/** Sorteio da hora dentro do dia local, sempre antes de `limite` (nunca no futuro). */
function antes(instante: Date, limite: Date): Date {
  return instante.getTime() > limite.getTime() ? limite : instante
}

/** Faz o que a tela faz com um conflito da equipe: chama sem impressão e, se o servidor pedir confirmação, chama de novo com a que ele devolveu. */
async function confirmando<T>(rodar: (acknowledged?: string) => Promise<T>): Promise<T> {
  try {
    return await rodar()
  } catch (e) {
    if (e instanceof DomainError && e.reason === 'needs_confirmation') {
      const ack = e.details?.['acknowledgement']
      if (typeof ack === 'string') return rodar(ack)
    }
    throw e
  }
}

export async function criarDemo(
  prisma: PrismaClient,
  opts: {
    now?: Date
    log?: (t: string) => void
    /** `DEMO_SENHA`: a senha do dono e do cliente fictício. Sem ela, senhas aleatórias que ninguém conhece. */
    senha?: string | undefined
    /** `DEMO_CLIENTE_EMAIL`: o e-mail do cliente principal. Sem ele, um e-mail fictício. */
    emailCliente?: string | undefined
    /** Recebe as senhas geradas logo depois de a conta ser gravada (antes do resto, que é demorado e pode falhar). Nunca são guardadas. */
    aoCriar?: (senhas: DemoSenhas) => void
  } = {},
): Promise<DemoResultado> {
  const now = opts.now ?? new Date()
  const log = opts.log ?? (() => undefined)
  const resumo: Record<string, number> = {}
  const senhaFixa = opts.senha === undefined || opts.senha === '' ? null : opts.senha
  if (senhaFixa !== null) {
    const ok = passwordSchema.safeParse(senhaFixa)
    if (!ok.success) throw new Error('DEMO_SENHA não atende às regras de senha (tamanho e tipos de caractere). Nada foi alterado.')
  }
  const emailCliente = opts.emailCliente?.trim().toLowerCase() || null
  if (emailCliente !== null && (emailCliente.length > 254 || !EMAIL_VALIDO.test(emailCliente))) throw new Error('DEMO_CLIENTE_EMAIL não é um e-mail válido. Nada foi alterado.')
  // Só o que esta rodada enfileirar (aviso ou sincronização com o Google) é descartado no fim; o que o app marcou fica como está.
  const inicioDaRodada = new Date(Date.now() - 60_000)
  const tocados = new Set<string>()
  const pronto = (extra: Partial<DemoResultado>): DemoResultado => ({
    slug: DEMO_SLUG,
    jaExistia: false,
    ignorada: null,
    senhaGerada: false,
    donoJaTinhaSenha: false,
    clientePrincipalCriado: false,
    resumo,
    ...extra,
  })

  // ---- 1. Conta, dono e equipe (cru) ------------------------------------------------------------------------------
  let negocio = await prisma.business.findUnique({ where: { slug: DEMO_SLUG }, select: { id: true, status: true } })
  if (negocio) {
    const nossa = await prisma.auditLog.findFirst({ where: { businessId: negocio.id, action: ACAO_CRIADA }, select: { id: true } })
    if (!nossa) throw new Error(`Já existe uma conta com o identificador "${DEMO_SLUG}" que não é a de demonstração. Nada foi alterado.`)
    if (negocio.status !== 'ACTIVE') return pronto({ jaExistia: true, ignorada: 'inativa' })
  } else {
    // A auditoria de criação sobrevive à exclusão da conta (o vínculo vira nulo, o `metadata` fica): é o marcador de que a loja já existiu.
    const jaExistiu = await prisma.auditLog.findFirst({ where: { action: ACAO_CRIADA, metadata: { path: ['slug'], equals: DEMO_SLUG } }, select: { id: true } })
    if (jaExistiu) return pronto({ ignorada: 'apagada' })
  }
  const jaExistia = negocio !== null

  // A pessoa do cliente principal vale em qualquer loja: se já existe, fica como está.
  const clientePrincipal = DEMO_CLIENTES[DEMO_CLIENTE_PRINCIPAL]
  if (!clientePrincipal) throw new Error('A demonstração precisa de um cliente principal.')
  const emailPrincipal = emailDoCliente(clientePrincipal, emailCliente)
  let pessoaPrincipal = await prisma.user.findUnique({ where: { email: emailPrincipal }, select: { id: true, name: true } })
  const principalJaExistia = pessoaPrincipal !== null
  let senhaClienteGerada: string | null = null
  if (!pessoaPrincipal) {
    // E-mail real: a pessoa nasce sem senha (entra por "Esqueci a senha" ou pelo Google), para a senha da demo nunca abrir uma conta de verdade.
    const ficticio = emailPrincipal.endsWith('.example')
    const senha = ficticio ? (senhaFixa ?? senhaAleatoria()) : null
    if (ficticio && senhaFixa === null) senhaClienteGerada = senha
    pessoaPrincipal = await prisma.user.create({
      data: { name: clientePrincipal.nome, searchName: searchKey(clientePrincipal.nome), email: emailPrincipal, passwordHash: senha === null ? null : await hashPassword(senha), emailVerifiedAt: new Date() },
      select: { id: true, name: true },
    })
  }

  let senhaDonoGerada: string | null = null
  let donoJaTinhaSenha = false
  if (!negocio) {
    const { outraLoja, violouUmaLoja } = await import('../src/server/domain/platform/access-core')
    const senha = senhaFixa ?? senhaAleatoria()
    // Cada login da equipe pertence a uma loja só: se algum e-mail da demo já é ativo em outra loja, para aqui, com a frase clara.
    const emailsDaDemo = [DEMO_DONO.email, DEMO_GERENTE.email, ...DEMO_PROFISSIONAIS.map((p) => demoEmail(p.apelido))]
    const ocupado = await prisma.membership.findFirst({ where: { active: true, user: { email: { in: emailsDaDemo } } }, select: { user: { select: { email: true } } } })
    if (ocupado) {
      throw new Error(`${outraLoja().message} O e-mail ${ocupado.user.email} já é de outra loja, então a conta de demonstração não foi criada e nada foi gravado. Desative esse acesso na outra loja e rode o comando de novo.`)
    }
    const donoExistente = await prisma.user.findUnique({ where: { email: DEMO_DONO.email }, select: { id: true } })
    const hashDono = donoExistente ? null : await hashPassword(senha)
    // Cada pessoa da equipe tem senha aleatória que ninguém conhece (não é impressa nem guardada): ninguém entra por elas.
    const equipe = [
      { nome: DEMO_GERENTE.nome, email: DEMO_GERENTE.email, papel: 'MANAGER' as const },
      ...DEMO_PROFISSIONAIS.map((p) => ({ nome: p.nome, email: demoEmail(p.apelido), papel: 'PROFESSIONAL' as const })),
    ]
    const hashesEquipe = await Promise.all(equipe.map(() => hashPassword(senhaAleatoria())))
    negocio = await prisma
      .$transaction(async (tx) => {
        const conta = await tx.business.create({
          data: {
            slug: DEMO_SLUG,
            name: DEMO_NOME,
            searchName: searchKey(DEMO_NOME),
            niche: 'PET',
            email: DEMO_CONTATO.email,
            phone: normalizeContactPhone(DEMO_CONTATO.phone),
            addressLine: DEMO_CONTATO.addressLine,
            postalCode: DEMO_CONTATO.postalCode,
            city: DEMO_CONTATO.city,
            state: DEMO_CONTATO.state,
            branding: { create: { displayName: DEMO_NOME, primaryColor: DEMO_MARCA.primaria, accentColor: DEMO_MARCA.destaque } },
            modules: { create: { loyalty: true, banners: true, store: true } },
            settings: { create: { nicheOptions: { servesCats: true } } },
          },
          select: { id: true, status: true },
        })
        const donoId =
          donoExistente?.id ??
          (await tx.user.create({ data: { name: DEMO_DONO.nome, searchName: searchKey(DEMO_DONO.nome), email: DEMO_DONO.email, passwordHash: hashDono, emailVerifiedAt: new Date() }, select: { id: true } })).id
        await tx.membership.create({ data: { businessId: conta.id, userId: donoId, role: 'OWNER' } })
        for (const [n, pessoa] of equipe.entries()) {
          const existente = await tx.user.findUnique({ where: { email: pessoa.email }, select: { id: true } })
          const userId =
            existente?.id ??
            (await tx.user.create({ data: { name: pessoa.nome, searchName: searchKey(pessoa.nome), email: pessoa.email, passwordHash: hashesEquipe[n] ?? null, ...(hashesEquipe[n] ? { emailVerifiedAt: new Date() } : {}) }, select: { id: true } })).id
          await tx.membership.create({ data: { businessId: conta.id, userId, role: pessoa.papel } })
        }
        await tx.auditLog.create({
          data: { businessId: conta.id, actorType: 'SYSTEM', actorName: 'Demonstração', action: ACAO_CRIADA, targetType: 'business', targetId: conta.id, metadata: { slug: DEMO_SLUG } },
        })
        return conta
      })
      .catch((e: unknown) => {
        // A corrida com outro convite é barrada pelo índice de um vínculo ativo por login: mesma resposta clara.
        if (violouUmaLoja(e)) throw new Error(`${outraLoja().message} A conta de demonstração não foi criada e nada foi gravado.`)
        throw e
      })
    if (donoExistente) donoJaTinhaSenha = true
    else if (senhaFixa === null) senhaDonoGerada = senha
  }
  const businessId = negocio.id
  // O começo do dono já vem concluído e dispensado: a demonstração não abre o passo a passo (cru: a linha só nasce com a conta).
  await prisma.onboardingProgress.upsert({
    where: { businessId },
    create: { businessId, doneSteps: [...PASSOS_DO_COMECO], wizardFinishedAt: now, completedAt: now, dismissedAt: now },
    update: {},
  })
  if (senhaDonoGerada !== null || senhaClienteGerada !== null) opts.aoCriar?.({ dono: senhaDonoGerada, cliente: senhaClienteGerada })
  // As contas fictícias (.example) não recebem e-mail, então "Esqueci a senha" não chega a elas: DEMO_SENHA, se existir, vale para elas em
  // toda rodada (inclusive quando só foi definida depois da primeira). Uma pessoa de e-mail real nunca tem a senha trocada.
  if (senhaFixa !== null) {
    for (const email of [DEMO_DONO.email, emailPrincipal]) {
      if (!email.endsWith('.example')) continue
      const pessoa = await prisma.user.findUnique({ where: { email }, select: { id: true, passwordHash: true } })
      if (pessoa && !(pessoa.passwordHash !== null && (await verifyPassword(pessoa.passwordHash, senhaFixa)))) {
        await prisma.user.update({ where: { id: pessoa.id }, data: { passwordHash: await hashPassword(senhaFixa) } })
        log(`A senha de ${email} agora é a de DEMO_SENHA.`)
      }
    }
  }
  log(`Logins: dono ${DEMO_DONO.email}; cliente principal ${emailPrincipal}${emailPrincipal.endsWith('.example') ? '' : ' (sem senha: entra por "Esqueci a senha" ou pelo Google)'}.`)
  log(jaExistia ? 'Loja já existe; conferindo o que falta.' : 'Loja criada.')

  const d = await dominio()
  // Relógio mutável: cada operação roda no instante em que ela "aconteceu".
  const relogio = { t: now }
  const clock = () => relogio.t
  const dono = await prisma.membership.findFirstOrThrow({ where: { businessId, role: 'OWNER', user: { email: DEMO_DONO.email } }, include: { user: { select: { name: true } } } })
  const atorEquipe: Actor = { kind: 'member', userId: dono.userId, membershipId: dono.id, name: dono.user.name, role: 'OWNER' }
  const ctx: TenantContext = await d.contexto.createTenantContext({ businessId, actor: atorEquipe, clock, channel: 'panel' })
  const sistema = await d.contexto.createSystemContext(businessId, clock)
  const tz = ctx.timeZone
  const hoje = todayIn(tz, now)
  const doCliente = (c: { id: string; name: string }) => d.contexto.createTenantContext({ businessId, actor: { kind: 'customer', customerId: c.id, name: c.name }, clock, channel: 'app' })

  // Os clientes da demo têm e-mail de formato real, e o principal pode ter um e-mail de verdade. Em produção o agendador roda junto e
  // pega qualquer aviso PENDING já vencido: então, antes de qualquer marcação, todos os avisos ficam desligados (nada é enfileirado)
  // e os do cliente só voltam a ligar no fim. Se a execução parar no meio, os avisos seguem desligados até a próxima rodada concluir.
  const tipos = Object.values(NotificationKind)
  const tiposDoCliente = tipos.filter((k) => !k.startsWith('STAFF_') && !k.startsWith('PROFESSIONAL_'))
  const emTodos = (email: boolean, lista: readonly NotificationKind[]) => {
    const patch: Partial<Record<NotificationKind, { email: boolean }>> = {}
    for (const k of lista) patch[k] = { email }
    return patch
  }
  await d.avisos.updateNotificationSettings(ctx, emTodos(false, tipos))

  // Marcações inventadas pelo roteiro não vão para a Google Agenda de ninguém (a pessoa do cliente principal pode ter ligado a dela):
  // a linha da fila fica como já enviada. Roda depois de cada marcação, para o agendador não pegar a linha no meio.
  const silenciarAgenda = async () => {
    if (tocados.size === 0) return
    // O que já está na agenda de um cliente fica na fila: o agendador precisa atualizar ou tirar o evento de lá.
    await prisma.$executeRaw`update calendar_syncs set synced_generation = generation where business_id = ${businessId}::uuid and synced_generation < generation and customer_placed_user_id is null and appointment_id = any(${[...tocados]}::uuid[])`
  }
  try {
    const secaoFeita = async (secao: string) => (await prisma.auditLog.count({ where: { businessId, action: ACAO_SECAO, targetId: secao } })) > 0
    const concluirSecao = async (secao: string) => {
      await d.audit.audit(ctx, { action: ACAO_SECAO, targetType: 'demo', targetId: secao })
      log(`Seção concluída: ${secao}.`)
    }
    const secao = async (nome: string, corpo: () => Promise<void>) => {
      if (await secaoFeita(nome)) return
      relogio.t = now
      await corpo()
      relogio.t = now
      await concluirSecao(nome)
    }

    // ---- 2. Configuração (avisos) -------------------------------------------------------------------
    await secao('configuracao', async () => {
      // Avisos para a equipe usariam os e-mails fictícios da equipe: ficam desligados para sempre. Os do cliente só são
      // religados no fim da rodada (veja acima).
      await d.avisos.updateNotificationSettings(ctx, {
        STAFF_NEW_APPOINTMENT: { email: false },
        STAFF_APPOINTMENT_CANCELED: { email: false },
        STAFF_APPOINTMENT_RESCHEDULED: { email: false },
        PROFESSIONAL_FREE_EARLY: { email: false },
      })
    })

    // ---- 2b. Marca e imagens dos banners (a cada rodada) ------------------------------------------------
    const anexarBanner = async (bannerId: string, foto: string, bytes: Uint8Array) => {
      await d.banners.setBannerImage(ctx, bannerId, { bytes })
      const { imageUploadId } = await ctx.db.banner.findUniqueOrThrow({ where: { id: bannerId }, select: { imageUploadId: true } })
      await d.audit.audit(ctx, { action: ACAO_BANNER, targetType: 'Banner', targetId: bannerId, metadata: { foto, uploadId: imageUploadId } })
    }
    /**
     * O banner do roteiro que ainda está com a imagem que o roteiro pôs; `null` se o dono o apagou ou trocou a imagem. Sem o registro de
     * qual imagem foi posta, vale o banner de mesmo título com imagem gravada até a seção `banners` terminar.
     */
    const bannerDoRoteiro = async (b: (typeof DEMO_BANNERS)[number]): Promise<string | null> => {
      const registro = await prisma.auditLog.findFirst({ where: { businessId, action: ACAO_BANNER, metadata: { path: ['foto'], equals: b.foto } }, orderBy: { createdAt: 'desc' }, select: { metadata: true } })
      if (registro) {
        const posta = registro.metadata && typeof registro.metadata === 'object' && !Array.isArray(registro.metadata) ? registro.metadata['uploadId'] : undefined
        if (typeof posta !== 'string') return null
        return (await ctx.db.banner.findFirst({ where: { imageUploadId: posta }, select: { id: true } }))?.id ?? null
      }
      const fim = await prisma.auditLog.findFirst({ where: { businessId, action: ACAO_SECAO, targetId: 'banners' }, select: { createdAt: true } })
      if (!fim) return null
      return (await ctx.db.banner.findFirst({ where: { title: b.titulo, image: { createdAt: { lte: fim.createdAt } } }, orderBy: { createdAt: 'asc' }, select: { id: true } }))?.id ?? null
    }
    {
      const imagens = await renderDemoBrandImages()
      const fotosDosBanners = await Promise.all(DEMO_BANNERS.map(async (b) => ({ ...b, bytes: (await lerFoto(b.foto)).bytes })))
      const resumoDasImagens = createHash('sha256')
        .update(JSON.stringify(DEMO_MARCA))
        .update(imagens.logo)
        .update(imagens.symbol)
        .update(imagens.favicon)
        .update(imagens.loginImage)
      for (const b of fotosDosBanners) resumoDasImagens.update(b.bytes)
      const assinatura = resumoDasImagens.digest('hex')
      const ultima = await prisma.auditLog.findFirst({ where: { businessId, action: ACAO_MARCA }, orderBy: { createdAt: 'desc' }, select: { metadata: true } })
      const gravada = ultima?.metadata && typeof ultima.metadata === 'object' && !Array.isArray(ultima.metadata) ? ultima.metadata['assinatura'] : undefined
      // Só quando a marca do roteiro mudou (ou nunca foi aplicada): nome, cores e imagens que o dono trocou no painel não voltam.
      // Os banners do roteiro levam o texto nas cores da marca, então a imagem deles troca junto (a seção `banners` roda uma vez só).
      if (gravada !== assinatura) {
        await prisma.$transaction([
          prisma.business.update({ where: { id: businessId }, data: { name: DEMO_MARCA.nome, searchName: searchKey(DEMO_MARCA.nome), version: { increment: 1 } } }),
          prisma.businessBranding.update({
            where: { businessId },
            data: { displayName: DEMO_MARCA.nome, primaryColor: DEMO_MARCA.primaria, accentColor: DEMO_MARCA.destaque, version: { increment: 1 } },
          }),
        ])
        await d.marca.replaceBrandImage(ctx, 'logo', { bytes: imagens.logo })
        await d.marca.replaceBrandImage(ctx, 'symbol', { bytes: imagens.symbol })
        await d.marca.replaceBrandImage(ctx, 'favicon', { bytes: imagens.favicon })
        await d.marca.replaceBrandImage(ctx, 'loginImage', { bytes: imagens.loginImage })
        for (const b of fotosDosBanners) {
          const id = await bannerDoRoteiro(b)
          if (id !== null) await anexarBanner(id, b.foto, b.bytes)
        }
        await d.audit.audit(ctx, { action: ACAO_MARCA, targetType: 'demo', targetId: 'marca', metadata: { assinatura } })
        log('Marca aplicada.')
      }
    }

    // ---- 3. Catálogo e equipe ------------------------------------------------------------------------------------
    await secao('catalogo', async () => {
      const existentes = await ctx.db.service.findMany({ select: { id: true, name: true, imageUploadId: true } })
      const servicos: { id: string }[] = []
      for (const s of DEMO_SERVICOS) {
        const achado = existentes.find((e) => e.name === s.nome)
        const servico =
          achado ??
          (await d.servicos.createService(ctx, {
            name: s.nome,
            description: s.descricao,
            icon: s.icone,
            rewardPoints: pontosDoServico(s),
            clubOnly: false,
            pricingMode: 'BY_VARIANT' as const,
            variantPrices: VARIANTES_DE_PRECO.map((variant, i) => ({ variant, priceCents: s.precos[i]?.priceCents ?? 0, durationMin: s.precos[i]?.durationMin ?? 30 })),
          }))
        servicos.push(servico)
        if (achado === undefined || achado.imageUploadId === null) await d.servicos.setServiceImage(ctx, servico.id, await lerFoto(s.foto))
      }
      const jaPro = await ctx.db.professional.findMany({ select: { id: true, name: true, avatarUploadId: true } })
      for (const p of DEMO_PROFISSIONAIS) {
        const achado = jaPro.find((x) => x.name === p.nome)
        let profId = achado?.id
        if (!profId) {
          const vinculo = await prisma.membership.findFirstOrThrow({ where: { businessId, user: { email: demoEmail(p.apelido) } } })
          const criado = await d.profissionais.createProfessional(ctx, {
            name: p.nome,
            bio: p.bio,
            commissionBps: p.comissaoBps,
            membershipId: vinculo.id,
            serviceIds: p.servicos.flatMap((n) => (servicos[n] ? [servicos[n].id] : [])),
          })
          profId = criado.id
          await d.horarios.setWeekSchedule(ctx, criado.id, {
            SUNDAY: [],
            MONDAY: p.expediente.MONDAY ?? [],
            TUESDAY: p.expediente.TUESDAY ?? [],
            WEDNESDAY: p.expediente.WEDNESDAY ?? [],
            THURSDAY: p.expediente.THURSDAY ?? [],
            FRIDAY: p.expediente.FRIDAY ?? [],
            SATURDAY: p.expediente.SATURDAY ?? [],
          })
        }
        if (achado === undefined || achado.avatarUploadId === null) await d.avatar.setProfessionalAvatar(ctx, profId, await lerFoto(p.foto))
      }
      resumo['serviços'] = servicos.length
    })

    // ---- 3b. Unidades ---------------------------------------------------------------------------------------------
    // Duas unidades (Batel e Água Verde) e quem atende em cada uma. Só na primeira vez: depois o dono mexe como quiser. As marcações que já
    // existiam (de antes das unidades) ficam na primeira unidade de quem atendeu (cru: não há função que ponha unidade em lote).
    await secao('unidades', async () => {
      // Só quando a conta não tem unidade nenhuma (nem arquivada): se o dono renomeou, arquivou ou religou alguém, a rodada seguinte não desfaz.
      if ((await prisma.unit.count({ where: { businessId } })) > 0) return
      const criadas = await d.unidades.listUnits(ctx, { includeInactive: true })
      const ids: string[] = []
      for (const u of DEMO_UNIDADES) {
        const achada = criadas.find((c) => c.name === u.nome)
        ids.push((achada ?? (await d.unidades.createUnit(ctx, { name: u.nome, addressLine: u.addressLine, city: u.city, state: u.state, postalCode: u.postalCode, phone: u.phone }))).id)
      }
      const pros = await ctx.db.professional.findMany({ where: { name: { in: DEMO_PROFISSIONAIS.map((p) => p.nome) } }, select: { id: true, name: true } })
      for (const p of DEMO_PROFISSIONAIS) {
        const achado = pros.find((x) => x.name === p.nome)
        if (!achado) continue
        await d.ligacoes.setProfessionalUnits(ctx, achado.id, p.unidades.flatMap((n) => ids[n] ?? []))
        const primeira = ids[p.unidades[0] ?? 0]
        if (primeira) await prisma.appointment.updateMany({ where: { businessId, professionalId: achado.id, unitId: null }, data: { unitId: primeira } })
      }
      resumo['unidades'] = ids.length
    })

    // ---- 4. Clientes e pets --------------------------------------------------------------------------------------
    // Cliente com conta: a pessoa (senha aleatória que ninguém conhece) e o cliente ligado a ela (cru: ligar uma pessoa a um cliente
    // nasce do cadastro pela loja). Cliente de balcão: pela função de domínio, sem pessoa. O principal fica fora da seção e é conferido
    // em toda rodada (veja `ligarPrincipal`): `DEMO_CLIENTE_EMAIL` pode ser definido ou trocado depois da primeira partida.
    const petsDe = async (c: (typeof DEMO_CLIENTES)[number], cliente: { id: string }) => {
      const rows = await ctx.db.pet.findMany({ where: { customerId: cliente.id }, select: { id: true, name: true, photoUploadId: true } })
      for (const p of c.pets) {
        let pet = rows.find((r) => r.name === p.nome)
        if (!pet) {
          const criado = await d.pets.createPet(ctx, cliente.id, {
            name: p.nome,
            species: p.especie,
            size: p.porte,
            breed: p.raca,
            coat: p.pelagem,
            careNotes: p.cuidados ?? null,
          })
          pet = { id: criado.id, name: p.nome, photoUploadId: null }
        }
        if (p.foto !== undefined && pet.photoUploadId === null) await d.fotoPet.setPetPhoto(ctx, pet.id, await lerFoto(p.foto))
      }
    }
    const ficticio = (email: string) => email.endsWith('.example')
    /**
     * A pessoa de e-mail real que era o cliente principal sai da loja: o cadastro já é de outra, então vão embora os dados pessoais que ela
     * pôs nele, os avisos na fila, a lembrança da loja nas sessões dela e os eventos na agenda dela do Google (quem os tira é o agendador).
     * A conta dela (nome, senha) não é tocada.
     */
    const soltarPessoa = (userId: string, customerId: string) => [
      prisma.customer.update({ where: { id: customerId }, data: { avatarUploadId: null, birthDate: null, notes: null } }),
      prisma.address.deleteMany({ where: { businessId, customerId } }),
      prisma.order.updateMany({
        where: { businessId, customerId },
        data: { shipRecipient: null, shipPostalCode: null, shipStreet: null, shipNumber: null, shipComplement: null, shipDistrict: null, shipCity: null, shipState: null, customerNote: null },
      }),
      prisma.appointment.updateMany({ where: { businessId, customerId, customerNote: { not: null } }, data: { customerNote: null } }),
      prisma.notification.updateMany({ where: { businessId, customerId, status: 'PENDING' }, data: { status: 'SKIPPED', skipReason: 'demonstracao' } }),
      prisma.session.updateMany({ where: { userId, customerBusinessId: businessId }, data: { customerBusinessId: null } }),
      prisma.calendarSync.updateMany({
        where: { businessId, customerPlacedUserId: userId },
        data: { generation: { increment: 1 }, attempts: 0, nextAttemptAt: null, failedAt: null, lastError: null },
      }),
    ]
    /**
     * Quem foi o cliente principal com um cadastro próprio (já era cliente da loja antes de `DEMO_CLIENTE_EMAIL`): reconhecido pelos pedidos
     * que só o roteiro paga (`demo-...`). Esse cadastro não volta para ninguém: é removido como em "Excluir minha conta nesta loja".
     */
    const removerAntigosPrincipais = async (atualId: string) => {
      const antigos = await prisma.customer.findMany({
        where: { businessId, id: { not: atualId }, userId: { not: null }, anonymizedAt: null, orders: { some: { payments: { some: { providerPaymentId: { startsWith: 'demo-' } } } } } },
        select: { id: true, userId: true, user: { select: { email: true } } },
      })
      for (const a of antigos) {
        if (a.userId === null || !a.user || ficticio(a.user.email)) continue
        // Pedido em andamento impede a remoção: os dele são do roteiro e terminam aqui.
        const abertos = await ctx.db.order.findMany({ where: { customerId: a.id, OR: [{ status: 'AWAITING_PAYMENT' }, { status: 'PAID', fulfillmentStatus: { not: 'DELIVERED' } }] }, select: { id: true } })
        for (const o of abertos) await d.pedidos.cancelOrder(ctx, o.id, { reason: 'Cliente desistiu da compra.' })
        await d.clientes.anonymizeCustomer(ctx, a.id)
        await prisma.$transaction(soltarPessoa(a.userId, a.id))
        log('A pessoa que era o cliente principal saiu desta loja; a conta dela continua como estava.')
      }
    }
    const ligarPrincipal = async () => {
      let cliente = await prisma.customer.findFirst({ where: { businessId, userId: pessoaPrincipal.id }, select: { id: true, name: true } })
      if (!cliente) {
        // A pessoa mudou (ou nunca foi ligada): o cliente principal que já existe passa para ela, com pets e histórico. Se ele foi
        // anonimizado ou apagado, nasce outro.
        const gravado = await prisma.auditLog.findFirst({ where: { businessId, action: ACAO_PRINCIPAL }, orderBy: { createdAt: 'desc' }, select: { metadata: true } })
        const idGravado = gravado?.metadata && typeof gravado.metadata === 'object' && !Array.isArray(gravado.metadata) ? gravado.metadata['customerId'] : undefined
        const achar = (where: { id: string } | { name: string }) =>
          prisma.customer.findFirst({ where: { businessId, anonymizedAt: null, ...where }, select: { id: true, avatarUploadId: true, user: { select: { id: true, email: true } } } })
        const antigo = (typeof idGravado === 'string' ? await achar({ id: idGravado }) : null) ?? (await achar({ name: clientePrincipal.nome }))
        const dados = {
          name: pessoaPrincipal.name,
          searchName: searchKey(pessoaPrincipal.name),
          email: emailPrincipal,
          // Telefone fictício só para o e-mail fictício: a pessoa real não ganha um número que não é dela.
          phone: emailPrincipal.endsWith('.example') ? normalizeContactPhone(demoTelefone(DEMO_CLIENTE_PRINCIPAL)) : null,
          userId: pessoaPrincipal.id,
          linkedAt: now,
        }
        const saiu = antigo?.user && !ficticio(antigo.user.email) ? antigo.user.id : null
        // Tudo junto: se a partida cair aqui, a próxima encontra o vínculo de antes e refaz.
        cliente = antigo
          ? (await prisma.$transaction([prisma.customer.update({ where: { id: antigo.id }, data: dados, select: { id: true, name: true } }), ...(saiu === null ? [] : soltarPessoa(saiu, antigo.id))]))[0]
          : await prisma.customer.create({ data: { businessId, ...dados, origin: 'APP', isClubMember: true }, select: { id: true, name: true } })
        await d.audit.audit(ctx, { action: ACAO_PRINCIPAL, targetType: 'customer', targetId: cliente.id, metadata: { customerId: cliente.id } })
        if (saiu !== null && antigo?.avatarUploadId) {
          const caminho = await d.arquivos.deleteUploadRecord(ctx.db, antigo.avatarUploadId)
          if (caminho !== null) await d.arquivos.removeUploadFile(caminho)
        }
        log(antigo ? `O cliente principal passou para ${emailCliente === null ? 'a pessoa fictícia' : 'a pessoa de DEMO_CLIENTE_EMAIL'}.` : 'Cliente principal criado.')
      }
      await removerAntigosPrincipais(cliente.id)
      // Pets só quando ele não tem nenhum: quem renomeou ou tirou um pet pelo app não vê o de antes voltar.
      if ((await ctx.db.pet.count({ where: { customerId: cliente.id } })) === 0) await petsDe(clientePrincipal, cliente)
    }
    await ligarPrincipal()
    const acharCliente = async (c: (typeof DEMO_CLIENTES)[number]) =>
      c.principal === true
        ? ctx.db.customer.findFirst({ where: { userId: pessoaPrincipal.id }, select: { id: true, name: true } })
        : ctx.db.customer.findFirst({ where: { name: c.nome }, select: { id: true, name: true } })
    await secao('clientes', async () => {
      for (const [n, c] of DEMO_CLIENTES.entries()) {
        if (c.principal === true || (await acharCliente(c))) continue
        const telefone = demoTelefone(n)
        if (c.conta) {
          const email = emailDoCliente(c, null)
          const existente = await prisma.user.findUnique({ where: { email }, select: { id: true } })
          const pessoaId =
            existente?.id ??
            (await prisma.user.create({ data: { name: c.nome, searchName: searchKey(c.nome), email, passwordHash: await hashPassword(senhaAleatoria()), emailVerifiedAt: new Date() }, select: { id: true } })).id
          await prisma.customer.create({
            data: { businessId, name: c.nome, searchName: searchKey(c.nome), email, phone: normalizeContactPhone(telefone), userId: pessoaId, linkedAt: now, origin: 'APP', isClubMember: c.clube ?? false },
          })
        } else {
          await d.clientes.createCustomer(ctx, { name: c.nome, phone: telefone, email: null, notes: null, isClubMember: c.clube ?? false })
        }
      }
      for (const c of DEMO_CLIENTES) {
        const cliente = c.principal === true ? null : await acharCliente(c)
        if (cliente) await petsDe(c, cliente)
      }
    })
    // O que alguém renomeou ou apagou pelo app (cliente, pet, profissional, serviço) fica de fora do roteiro, com uma linha no log.
    const clientePorIdx = await Promise.all(DEMO_CLIENTES.map((c) => acharCliente(c)))
    // Os ids dos pets de cada cliente, na ordem de `DEMO_CLIENTES[i].pets`.
    const petsDoCliente: (string | undefined)[][] = []
    for (const [i, c] of DEMO_CLIENTES.entries()) {
      const cliente = clientePorIdx[i]
      if (!cliente) {
        log(`Cliente de demonstração ausente (fica de fora): ${c.nome}.`)
        petsDoCliente.push(c.pets.map(() => undefined))
        continue
      }
      const rows = await ctx.db.pet.findMany({ where: { customerId: cliente.id }, select: { id: true, name: true } })
      petsDoCliente.push(
        c.pets.map((p) => {
          const achado = rows.find((r) => r.name === p.nome)
          if (!achado) log(`Pet de demonstração ausente (fica de fora): ${p.nome}.`)
          return achado?.id
        }),
      )
    }
    const profRows = await ctx.db.professional.findMany({ where: { name: { in: DEMO_PROFISSIONAIS.map((p) => p.nome) } }, select: { id: true, name: true } })
    const profPorIdx = DEMO_PROFISSIONAIS.map((p) => {
      const achado = profRows.find((x) => x.name === p.nome)
      if (!achado) log(`Profissional de demonstração ausente (fica de fora): ${p.nome}.`)
      return achado
    })
    // A unidade das marcações do roteiro: a primeira de cada profissional (sem unidades na conta, a marcação fica sem ela).
    const unidadesRows = await ctx.db.unit.findMany({ where: { archivedAt: null }, select: { id: true, name: true } })
    const unidadeDe = (profissional: number): { unitId?: string } => {
      const nome = DEMO_UNIDADES[DEMO_PROFISSIONAIS[profissional]?.unidades[0] ?? 0]?.nome
      const achada = unidadesRows.find((u) => u.name === nome)
      return achada ? { unitId: achada.id } : {}
    }
    const servRows = await ctx.db.service.findMany({ where: { name: { in: DEMO_SERVICOS.map((s) => s.nome) } }, select: { id: true, name: true } })
    const servPorIdx = DEMO_SERVICOS.map((s) => servRows.find((x) => x.name === s.nome)?.id ?? '')
    const principal = clientePorIdx[DEMO_CLIENTE_PRINCIPAL]
    if (!principal) throw new Error('Cliente principal ausente.')
    const variantesDoPrincipal = variantesDoCliente(clientePrincipal)
    const duracaoDaVisita = (servicos: readonly number[], pet: number) =>
      servicos.reduce((soma, n) => {
        const s = DEMO_SERVICOS[n]
        return soma + (s ? precoDoServico(s, variantesDoPrincipal[pet] ?? 'DOG_MEDIUM').durationMin : 0)
      }, 0)

    // ---- 5. Agenda -----------------------------------------------------------------------------------------------
    // Roda em toda rodada: estende o plano até hoje + 14 dias, garante o histórico e o horário futuro do cliente principal e
    // conclui o que já ficou no passado (só acrescenta).
    let diaEncaixe = ''
    {
      // A âncora fica registrada na primeira rodada: uma rodada retomada refaz exatamente o mesmo plano.
      const inicio = await prisma.auditLog.findFirst({ where: { businessId, action: ACAO_AGENDA }, select: { metadata: true } })
      const gravada = inicio?.metadata && typeof inicio.metadata === 'object' && !Array.isArray(inicio.metadata) ? inicio.metadata['ancora'] : undefined
      const ancora = typeof gravada === 'string' ? gravada : hoje
      if (!inicio) await d.audit.audit(ctx, { action: ACAO_AGENDA, targetType: 'demo', targetId: 'agenda', metadata: { ancora } })

      // Um feriado à frente e dois bloqueios de horário.
      let feriado = diaDeVisita(addDays(ancora, 10), 1, [])
      const fechamentos = await d.fechamentos.listClosures(ctx, {})
      const jaFechado = fechamentos.find((f) => f.reason === 'Feriado municipal')
      if (jaFechado) feriado = jaFechado.startDate
      else await d.fechamentos.createClosure(ctx, { startDate: feriado, endDate: feriado, reason: 'Feriado municipal' })
      const bloqueiosPlano = [
        { profissional: 2, data: addDays(ancora, 3), startMin: 840, endMin: 960, motivo: 'Consulta médica' },
        { profissional: 0, data: addDays(ancora, -10), startMin: 840, endMin: 1020, motivo: 'Curso de tosa' },
      ]
      for (const b of bloqueiosPlano) {
        const startsAt = minuteToInstant(b.data, b.startMin, tz)
        const dono = profPorIdx[b.profissional]
        if (!dono) continue
        const ja = await ctx.db.timeBlock.findFirst({ where: { professionalId: dono.id, startsAt } })
        if (!ja) await d.bloqueios.createTimeBlock(ctx, { professionalId: dono.id, startsAt, endsAt: minuteToInstant(b.data, b.endMin, tz), reason: b.motivo })
      }

      // As visitas do cliente principal ficam de fora do sorteio e reservadas nos horários delas.
      const visitas = PRINCIPAL_HISTORICO.map((f) => ({ ...f, data: diaDeVisita(addDays(ancora, f.dias), -1, [feriado]), fim: f.minuto + duracaoDaVisita(f.servicos, f.pet) }))
      // A janela do encaixe (manhã do primeiro dia útil depois da âncora) fica livre no plano; a seção "encaixe" a usa.
      diaEncaixe = diaDoEncaixe(ancora, [feriado])
      const reservas = [
        ...bloqueiosPlano,
        ...visitas.map((f) => ({ profissional: f.profissional, data: f.data, startMin: f.minuto, endMin: f.fim })),
        { profissional: JANELA_DO_ENCAIXE.profissional, data: diaEncaixe, startMin: JANELA_DO_ENCAIXE.startMin, endMin: JANELA_DO_ENCAIXE.endMin },
      ]
      const plano = planejarAgenda({
        ancora,
        fuso: tz,
        fechados: [feriado],
        bloqueios: reservas,
        ate: addDays(hoje, DIAS_FUTURO),
        clientes: DEMO_CLIENTES.filter((c) => c.principal !== true).map((c) => ({ variantes: variantesDoCliente(c) })),
      })
      const existentes = await ctx.db.appointment.findMany({ select: { id: true, status: true, professionalId: true, startsAt: true } })
      const porChave = new Map(existentes.map((a) => [`${a.professionalId}|${String(a.startsAt.getTime())}`, a]))
      // Até onde o plano já foi marcado numa rodada anterior: um horário dessa parte que não está mais lá foi remarcado ou tirado pelo app e
      // não volta. Sem o marcador (primeira rodada, ou uma que parou no meio) vale o plano inteiro, sem duplicar o que já existe.
      const plano0 = await prisma.auditLog.findFirst({ where: { businessId, action: ACAO_PLANO }, orderBy: { createdAt: 'desc' }, select: { metadata: true } })
      const ateGravado = plano0?.metadata && typeof plano0.metadata === 'object' && !Array.isArray(plano0.metadata) ? plano0.metadata['ate'] : undefined
      const marcadoAte = typeof ateGravado === 'string' ? fromIsoInstant(ateGravado).getTime() : null
      let n = 0
      let pulados = 0
      // Histórico do cliente principal: as visitas já concluídas pelo "agora".
      for (const f of marcadoAte === null ? visitas : []) {
        const prof = profPorIdx[f.profissional]
        const petId = petsDoCliente[DEMO_CLIENTE_PRINCIPAL]?.[f.pet]
        if (!prof || !petId) continue
        const startsAt = minuteToInstant(f.data, f.minuto, tz)
        if (porChave.has(`${prof.id}|${String(startsAt.getTime())}`)) continue
        relogio.t = now
        const feita = await d.agendamentos.bookAppointment(ctx, { customerId: principal.id, petId, professionalId: prof.id, serviceIds: f.servicos.map((i) => servPorIdx[i] ?? ''), startsAt, ...unidadeDe(f.profissional) })
        tocados.add(feita.id)
      }
      await silenciarAgenda()
      for (const m of plano) {
        const prof = profPorIdx[m.profissional]
        const cliente = clientePorIdx[m.cliente]
        const petId = petsDoCliente[m.cliente]?.[m.pet]
        if (!prof || !cliente || !petId) continue
        let ag: { id: string; status: string } | undefined = porChave.get(`${prof.id}|${String(m.startsAt.getTime())}`)
        if (!ag) {
          if (marcadoAte !== null && m.startsAt.getTime() <= marcadoAte) continue
          relogio.t = now
          try {
            const marcado = await d.agendamentos.bookAppointment(ctx, {
              customerId: cliente.id,
              petId,
              professionalId: prof.id,
              serviceIds: m.servicos.map((i) => servPorIdx[i] ?? ''),
              startsAt: m.startsAt,
              ...unidadeDe(m.profissional),
            })
            ag = { id: marcado.id, status: 'CONFIRMED' }
            tocados.add(marcado.id)
          } catch (e) {
            // O horário foi tomado por outro (por exemplo, o do cliente principal numa rodada anterior): fica de fora.
            if (e instanceof DomainError) {
              pulados += 1
              continue
            }
            throw e
          }
        }
        tocados.add(ag.id)
        if (n % 20 === 19) await silenciarAgenda()
        const desfecho = desfechoDe(m, now)
        if (ag.status === 'CONFIRMED' || ag.status === 'PENDING') {
          if (desfecho === 'concluir') {
            relogio.t = antes(m.endsAt, now)
            await d.agendamentos.completeAppointment(ctx, ag.id)
          } else if (desfecho === 'faltar') {
            relogio.t = antes(addMinutes(m.startsAt, 15), now)
            await d.agendamentos.markNoShow(ctx, ag.id)
          } else if (desfecho === 'cancelar') {
            relogio.t = antes(addMinutes(m.startsAt, -180), now)
            await d.agendamentos.cancelAppointment(ctx, ag.id, { reason: n % 2 === 0 ? 'Cliente avisou que não poderá comparecer.' : 'Pet com sinais de resfriado; remarcar depois.' })
          }
        }
        n += 1
      }
      if (pulados > 0) log(`${String(pulados)} horário(s) do plano já estavam ocupados e ficaram de fora.`)
      await d.audit.audit(ctx, { action: ACAO_PLANO, targetType: 'demo', targetId: 'agenda', metadata: { ate: toIsoInstant(minuteToInstant(addDays(hoje, DIAS_FUTURO), 1439, tz)) } })
      await silenciarAgenda()

      // O cliente principal sempre tem UM horário futuro próximo: se o anterior já passou, marca o próximo no primeiro horário livre.
      const futuro = await ctx.db.appointment.count({ where: { customerId: principal.id, status: { in: ['PENDING', 'CONFIRMED'] }, startsAt: { gt: now } } })
      if (futuro === 0) {
        const prof = profPorIdx[PRINCIPAL_FUTURO.profissional]
        const petId = petsDoCliente[DEMO_CLIENTE_PRINCIPAL]?.[PRINCIPAL_FUTURO.pet]
        let marcado = false
        let dia = diaDeVisita(addDays(hoje, 1), 1, [feriado])
        for (let tentativa = 0; tentativa < 6 && !marcado && prof && petId; tentativa += 1) {
          for (const minuto of PRINCIPAL_FUTURO.horarios) {
            try {
              relogio.t = now
              const feita = await d.agendamentos.bookAppointment(ctx, {
                customerId: principal.id,
                petId,
                professionalId: prof.id,
                serviceIds: PRINCIPAL_FUTURO.servicos.map((i) => servPorIdx[i] ?? ''),
                startsAt: minuteToInstant(dia, minuto, tz),
                ...unidadeDe(PRINCIPAL_FUTURO.profissional),
              })
              tocados.add(feita.id)
              marcado = true
              break
            } catch (e) {
              if (!(e instanceof DomainError)) throw e
            }
          }
          dia = diaDeVisita(addDays(dia, 1), 1, [feriado])
        }
        if (!marcado) log('Não foi achado horário livre para o próximo horário do cliente principal.')
      }

      // O que já passou e ainda está aberto (as visitas do cliente principal, o futuro de uma rodada anterior) termina concluído.
      const vencidos = await ctx.db.appointment.findMany({ where: { status: { in: ['PENDING', 'CONFIRMED'] }, endsAt: { lte: now } }, orderBy: { endsAt: 'asc' }, select: { id: true, endsAt: true } })
      for (const a of vencidos) {
        relogio.t = antes(a.endsAt, now)
        await d.agendamentos.completeAppointment(ctx, a.id)
        tocados.add(a.id)
      }
      await silenciarAgenda()
      relogio.t = now
    }

    // ---- 5b. Encaixe ----------------------------------------------------------------------------------------------
    // Um só, no futuro: o atendimento normal da Fernanda às 10:00 e, por cima dele, o encaixe das 10:30 (a equipe confirma o conflito,
    // como a tela faz). Só roda quando o dia ainda não passou.
    await secao('encaixe', async () => {
      const fernanda = profPorIdx[JANELA_DO_ENCAIXE.profissional]
      if (!fernanda || diaEncaixe <= hoje) {
        log('O dia do encaixe já passou: nenhum encaixe foi criado.')
        return
      }
      const cliente = (indice: number) => {
        const c = clientePorIdx[indice]
        const pet = petsDoCliente[indice]?.[0]
        return c && pet ? { customerId: c.id, petId: pet } : null
      }
      const normal = cliente(3)
      const encaixe = cliente(8)
      if (!normal || !encaixe) {
        log('Falta um cliente do encaixe: nenhum encaixe foi criado.')
        return
      }
      const horaNormal = minuteToInstant(diaEncaixe, JANELA_DO_ENCAIXE.startMin, tz)
      const horaEncaixe = minuteToInstant(diaEncaixe, JANELA_DO_ENCAIXE.startMin + 30, tz)
      // Uma rodada que parou entre os dois já deixou o normal marcado; uma janela tomada por outro (ou já feita) não derruba a partida.
      const jaMarcado = (startsAt: Date) => ctx.db.appointment.findFirst({ where: { professionalId: fernanda.id, startsAt, status: { in: ['PENDING', 'CONFIRMED'] } }, select: { id: true } })
      try {
        if (!(await jaMarcado(horaNormal))) tocados.add((await d.agendamentos.bookAppointment(ctx, { ...normal, professionalId: fernanda.id, serviceIds: [servPorIdx[0] ?? ''], startsAt: horaNormal, ...unidadeDe(JANELA_DO_ENCAIXE.profissional) })).id)
        if (!(await jaMarcado(horaEncaixe))) {
          const feito = await confirmando((acknowledged) =>
            d.agendamentos.bookAppointment(ctx, {
              ...encaixe,
              professionalId: fernanda.id,
              serviceIds: [servPorIdx[4] ?? ''],
              startsAt: horaEncaixe,
              ...unidadeDe(JANELA_DO_ENCAIXE.profissional),
              ...(acknowledged ? { acknowledged } : {}),
            }),
          )
          tocados.add(feito.id)
        }
      } catch (e) {
        if (!(e instanceof DomainError)) throw e
        log('A janela do encaixe está ocupada: o encaixe ficou de fora.')
      }
      await silenciarAgenda()
    })

    // ---- 6. Fidelidade ------------------------------------------------------------------------------------------
    await secao('fidelidade', async () => {
      const existentes = await ctx.db.prize.findMany({ select: { id: true, name: true, imageUploadId: true } })
      const premios: { id: string; costPoints: number }[] = []
      for (const p of DEMO_PREMIOS) {
        const achado = existentes.find((e) => e.name === p.nome)
        const premio = achado ?? (await d.premios.createPrize(ctx, { name: p.nome, description: p.descricao, costPoints: p.pontos, stock: p.estoque, active: true }))
        premios.push({ id: premio.id, costPoints: p.pontos })
        if (achado === undefined || achado.imageUploadId === null) await d.premios.setPrizeImage(ctx, premio.id, await lerFoto(p.foto))
      }
      const cfg = await d.fidelidade.getLoyaltySettings(ctx)
      if (!cfg.rankingEnabled) await d.fidelidade.updateLoyaltySettings(ctx, cfg.version, { rankingEnabled: true })

      // Quem mais pontuou (menos o cliente principal) resgata primeiro; se faltar saldo, a equipe soma o que falta (pela função de domínio).
      const saldos = await ctx.db.loyaltyTransaction.groupBy({ by: ['customerId'], where: { customerId: { not: principal.id } }, _sum: { points: true } })
      const ordem = [...saldos].sort((a, b) => (b._sum.points ?? 0) - (a._sum.points ?? 0)).map((s) => s.customerId)
      const jaResgatado = await ctx.db.prizeRedemption.findMany({ where: { customerId: { not: principal.id } }, orderBy: { createdAt: 'asc' }, select: { id: true, status: true, customerId: true } })
      for (const [k, r] of DEMO_RESGATES.entries()) {
        const premio = premios[r.premio]
        if (!premio) continue
        relogio.t = antes(minuteToInstant(addDays(hoje, -r.diasAtras), 600 + k * 17, tz), now)
        let resgate = jaResgatado[k]
        if (!resgate) {
          const clienteId = ordem[k] ?? clientePorIdx[k]?.id
          if (!clienteId) continue
          const saldo = await d.ledger.getBalance(ctx.db, clienteId)
          if (saldo < premio.costPoints) await d.ledger.adjustPoints(ctx, { customerId: clienteId, points: premio.costPoints - saldo, reason: 'Bônus de boas-vindas' })
          const feito = await d.resgates.redeemPrize(ctx, { prizeId: premio.id, customerId: clienteId })
          resgate = { id: feito.redemption.id, status: 'PENDING', customerId: clienteId }
        }
        if (resgate.status === 'PENDING' && r.fim === 'entregue') await d.resgates.deliverRedemption(ctx, resgate.id)
        if (resgate.status === 'PENDING' && r.fim === 'cancelado') await d.resgates.cancelRedemption(ctx, resgate.id, { reason: 'Cliente desistiu do prêmio.' })
      }

      // O cliente principal: pontos extras com histórico, um prêmio já retirado e saldo acima de 200.
      for (const b of PRINCIPAL_PONTOS) {
        if ((await ctx.db.loyaltyTransaction.count({ where: { customerId: principal.id, reason: b.motivo } })) > 0) continue
        relogio.t = antes(minuteToInstant(addDays(hoje, -b.diasAtras), 560, tz), now)
        await d.ledger.adjustPoints(ctx, { customerId: principal.id, points: b.pontos, reason: b.motivo })
      }
      const premioDele = premios[PRINCIPAL_RESGATE.premio]
      if (premioDele && (await ctx.db.prizeRedemption.count({ where: { customerId: principal.id } })) === 0) {
        relogio.t = antes(minuteToInstant(addDays(hoje, -PRINCIPAL_RESGATE.diasAtras), 650, tz), now)
        const feito = await d.resgates.redeemPrize(ctx, { prizeId: premioDele.id, customerId: principal.id })
        relogio.t = antes(addMinutes(relogio.t, 90), now)
        await d.resgates.deliverRedemption(ctx, feito.redemption.id)
      }
      const saldo = await d.ledger.getBalance(ctx.db, principal.id)
      if (saldo < PRINCIPAL_SALDO_MINIMO) {
        relogio.t = now
        await d.ledger.adjustPoints(ctx, { customerId: principal.id, points: PRINCIPAL_SALDO_MINIMO - saldo, reason: 'Bônus de fidelidade' })
      }
    })

    // ---- 7. Banners ---------------------------------------------------------------------------------------------
    await secao('banners', async () => {
      const existentes = await ctx.db.banner.findMany({ select: { id: true, title: true, imageUploadId: true } })
      for (const b of DEMO_BANNERS) {
        const achado = existentes.find((e) => e.title === b.titulo)
        if (achado && achado.imageUploadId !== null) continue
        const id = achado?.id ?? (await d.banners.createBanner(ctx, { title: b.titulo, linkUrl: null, startsOn: null, endsOn: null, active: false })).id
        await anexarBanner(id, b.foto, (await lerFoto(b.foto)).bytes)
        await d.banners.updateBanner(ctx, id, { active: true })
      }
    })

    // ---- 8. Loja -------------------------------------------------------------------------------------
    await secao('loja', async () => {
      // Retirada no balcão e entrega (CEP de origem em Curitiba). O Mercado Pago não é ligado: a demonstração não chama serviço externo.
      const cfgLoja = await d.loja.getStoreSettings(ctx)
      if (cfgLoja.pickupInstructions === null) {
        await d.loja.updateStoreSettings(ctx, cfgLoja.version, {
          pickupEnabled: true,
          pickupInstructions: 'Retire no balcão, de segunda a sábado, das 8h às 18h. Leve o número do pedido.',
          shippingEnabled: true,
          originPostalCode: DEMO_CONTATO.postalCode,
          defaultPackage: cfgLoja.defaultPackage,
          paymentWindowMin: cfgLoja.paymentWindowMin,
        })
      }
      const cats = await ctx.db.productCategory.findMany({ select: { id: true, name: true } })
      const categorias: { id: string }[] = []
      for (const nome of DEMO_CATEGORIAS) categorias.push(cats.find((c) => c.name === nome) ?? (await d.categorias.createCategory(ctx, { name: nome })))
      const prods = await ctx.db.product.findMany({ select: { id: true, name: true, images: { select: { id: true } } } })
      for (const p of DEMO_PRODUTOS) {
        const achado = prods.find((x) => x.name === p.nome)
        if (achado && achado.images.length > 0) continue
        const id =
          achado?.id ??
          (
            await d.produtos.createProduct(ctx, {
              categoryId: categorias[p.categoria]?.id ?? null,
              name: p.nome,
              description: p.descricao,
              priceCents: p.centavos,
              promoPriceCents: p.promocao ?? null,
              stock: p.estoque,
              weightGrams: p.gramas,
              lengthCm: null,
              heightCm: null,
              widthCm: null,
              active: true,
            })
          ).id
        await d.produtos.addProductImage(ctx, id, await lerFoto(p.foto))
      }
    })

    // ---- 9. Pedidos ---------------------------------------------------------------------------------------------
    // Pagamento: `createOrder` não chama provedor nenhum; o pagamento aprovado entra por `applyPayment`, o mesmo caminho do
    // webhook, com o pagamento montado aqui (como a consulta ao Mercado Pago o devolveria). Nenhum `integrations()` é usado.
    // Roda em toda rodada e casa cada pedido do plano com o que já existe pelo cliente e pelos itens (não pela posição): só o que falta é criado.
    {
      const prods = await ctx.db.product.findMany({ select: { id: true, name: true } })
      const existentes = await ctx.db.order.findMany({
        orderBy: { number: 'asc' },
        select: { id: true, customerId: true, status: true, fulfillmentStatus: true, totalCents: true, items: { select: { productId: true, quantity: true } } },
      })
      const assinaturaDeItens = (itens: { productId: string | null; quantity: number }[]): string =>
        itens.map((i) => `${i.productId ?? '-'}x${String(i.quantity)}`).sort().join(',')
      const usados = new Set<string>()
      for (const p of DEMO_PEDIDOS) {
        relogio.t = antes(minuteToInstant(addDays(hoje, -p.diasAtras), p.minuto, tz), now)
        const cliente = clientePorIdx[p.cliente]
        if (!cliente) continue
        const linhas = p.linhas.map((l) => ({ productId: prods.find((x) => x.name === DEMO_PRODUTOS[l.produto]?.nome)?.id ?? '', quantity: l.qtd }))
        const quero = assinaturaDeItens(linhas)
        let pedido: { id: string; status: string; fulfillmentStatus: string; totalCents: number } | undefined = existentes.find(
          (o) => !usados.has(o.id) && o.customerId === cliente.id && assinaturaDeItens(o.items) === quero,
        )
        if (pedido) usados.add(pedido.id)
        if (!pedido) {
          const criado = await d.pedidos.createOrder(await doCliente(cliente), { lines: linhas, delivery: { method: 'PICKUP' }, note: null })
          pedido = { id: criado.order.id, status: 'AWAITING_PAYMENT', fulfillmentStatus: 'PENDING', totalCents: criado.order.totalCents }
          usados.add(pedido.id)
        }
        if (p.fim === 'cancelado') {
          if (pedido.status === 'AWAITING_PAYMENT') await d.pedidos.cancelOrder(await doCliente(cliente), pedido.id, { reason: 'Mudei de ideia.' })
          continue
        }
        if (pedido.status === 'AWAITING_PAYMENT') {
          relogio.t = antes(addMinutes(relogio.t, 10), now)
          await d.pagamentos.applyPayment(sistema, pedido.id, {
            id: `demo-${pedido.id}`,
            status: 'approved',
            statusDetail: 'accredited',
            amountCents: pedido.totalCents,
            currency: 'BRL',
            externalReference: pedido.id,
            approvedAt: relogio.t,
          })
          pedido = { ...pedido, status: 'PAID' }
        }
        if (pedido.status !== 'PAID') continue
        relogio.t = antes(addMinutes(relogio.t, 60), now)
        if (p.fim === 'cancelado_pago') {
          await d.pedidos.cancelOrder(ctx, pedido.id, { reason: 'Cliente desistiu da compra.' })
        } else if (p.fim === 'entregue') {
          if (pedido.fulfillmentStatus === 'PENDING') await d.pedidos.advanceFulfillment(ctx, pedido.id, { to: 'READY_FOR_PICKUP' })
          if (pedido.fulfillmentStatus !== 'DELIVERED') await d.pedidos.advanceFulfillment(ctx, pedido.id, { to: 'DELIVERED' })
        } else if (p.fim === 'pronto' && pedido.fulfillmentStatus === 'PENDING') {
          await d.pedidos.advanceFulfillment(ctx, pedido.id, { to: 'READY_FOR_PICKUP' })
        }
      }
      relogio.t = now
    }

  } finally {
    // ---- 10. Fim da rodada, inclusive quando ela falha (cru) ------------------------------------------------------
    // Descarta só o que esta rodada enfileirou (o que o app marcou antes dela fica), deixa de fora do Google Agenda as marcações
    // inventadas por ela e só então religa os avisos ao cliente. Se a rodada parar no meio, os avisos nunca ficam desligados.
    await prisma.notification.updateMany({ where: { businessId, status: 'PENDING', createdAt: { gte: inicioDaRodada } }, data: { status: 'SKIPPED', skipReason: 'demonstracao' } })
    await silenciarAgenda()
    await d.avisos.updateNotificationSettings(ctx, emTodos(true, tiposDoCliente))
  }

  resumo['clientes'] = await ctx.db.customer.count()
  resumo['agendamentos'] = await ctx.db.appointment.count()
  resumo['pedidos'] = await ctx.db.order.count()
  resumo['produtos'] = await ctx.db.product.count()
  return pronto({ jaExistia, senhaGerada: senhaDonoGerada !== null, donoJaTinhaSenha, clientePrincipalCriado: !principalJaExistia, resumo })
}

/** Mensagem segura para o log: o texto de um erro nosso (domínio ou validação) e só o nome de qualquer outro (o driver pode trazer a URL do banco). */
function textoDoErro(err: unknown): string {
  if (err instanceof DomainError) return err.message
  if (err instanceof Error && err.constructor === Error) return err.message
  return err instanceof Error ? err.name : 'erro desconhecido'
}

async function main(): Promise<void> {
  try {
    process.loadEnvFile()
  } catch {
    // Sem .env: valem as variáveis do ambiente.
  }
  // Em segundo plano (partida de produção) as senhas nunca são mostradas, e tudo no log leva o prefixo `[demo]`.
  const emSegundoPlano = process.argv.includes('--em-segundo-plano')
  const log = (t: string) => console.log(`[demo] ${t}`)
  // Segundo plano ao lado do servidor: um fio só e sem cache no tratamento das fotos, para não passar de uns 200 MB de memória.
  sharp.concurrency(1)
  sharp.cache(false)
  // Depois do `.env`: os módulos leem o ambiente ao serem carregados.
  const { prisma } = await import('../src/server/db/client')
  const { default: pg } = await import('pg')
  const { pgConfig } = await import('../src/server/db/connection')
  const { parseEnv, runtimeDatabaseUrl } = await import('../src/server/env')
  // A trava de duas instâncias: uma conexão só para ela, que a segura até o fim e a perde sozinha se o processo cair.
  const trava = new pg.Client(pgConfig(runtimeDatabaseUrl(parseEnv(process.env))))
  trava.on('error', () => undefined)
  try {
    await trava.connect()
    const { rows } = await trava.query<{ ok: boolean }>("select pg_try_advisory_lock(hashtextextended('platform:demo_loja', 0)) as ok")
    if (rows[0]?.ok !== true) {
      log('Outra instância já está criando a loja de demonstração; nada a fazer aqui.')
      return
    }
    // Só para teste local: simula outra data de hoje. Recusado em produção.
    const simulada = process.env['DEMO_NOW']
    if (simulada && process.env['NODE_ENV'] === 'production') throw new Error('DEMO_NOW não vale em produção.')
    const now = simulada ? fromIsoInstant(simulada) : undefined
    const { areaLink } = await import('../src/server/area-links')
    const { customerLinkUrl } = await import('../src/server/customer-link')
    const r = await criarDemo(prisma, {
      ...(now ? { now } : {}),
      log,
      senha: process.env['DEMO_SENHA'],
      emailCliente: process.env['DEMO_CLIENTE_EMAIL'],
      // As senhas geradas só existem aqui, no terminal: não vão para o log, a auditoria nem o banco (só o hash).
      ...(emSegundoPlano
        ? {}
        : {
            aoCriar: (senhas: DemoSenhas) => {
              console.log('')
              if (senhas.dono !== null) {
                console.log(`Dono: ${DEMO_DONO.email}`)
                console.log(`Senha do dono (aparece só desta vez; anote agora): ${senhas.dono}`)
              }
              if (senhas.cliente !== null) {
                console.log(`Senha do cliente principal (aparece só desta vez; anote agora): ${senhas.cliente}`)
              }
              console.log('')
            },
          }),
    })
    if (r.ignorada === 'apagada') {
      log(`A loja ${r.slug} foi apagada por um admin: não será recriada.`)
      return
    }
    if (r.ignorada === 'inativa') {
      log(`A loja ${r.slug} está arquivada ou suspensa: nada foi alterado.`)
      return
    }
    log(`Loja: ${r.slug}. Entrada: ${areaLink('app', '/entrar')}. Clientes: ${customerLinkUrl(DEMO_SLUG)}.`)
    log(`Resumo: ${Object.entries(r.resumo).map(([k, v]) => `${String(v)} ${k}`).join(', ')}.`)
    if (!r.senhaGerada && !r.jaExistia) log(r.donoJaTinhaSenha ? 'O e-mail do dono já era de uma pessoa existente: a senha dela não foi alterada.' : 'A senha do dono vem de DEMO_SENHA.')
  } finally {
    await trava.end().catch(() => undefined)
    await prisma.$disconnect()
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(
    () => process.exit(0),
    (err: unknown) => {
      console.error(`[demo] Falhou: ${textoDoErro(err)}`)
      process.exit(1)
    },
  )
}
