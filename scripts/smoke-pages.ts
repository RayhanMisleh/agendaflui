// Fumaça por HTTP das telas do painel dev e do app (entrada, área do cliente e painel da loja): sobe `next start`, entra com uma sessão temporária de admin (painel dev) e
// outra de pessoa, o dono da conta de demonstração (app), e pede cada página das listas abaixo. Falha se
// alguma não responder 200 ou trouxer marca de erro do Next. Sem navegador. As sessões temporárias são apagadas no fim.
// Antes: `npm run build` e o banco de desenvolvimento com o seed (este script sobe o banco se a porta 54329 estiver livre).
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import type { ChildProcess } from 'node:child_process'
import { request } from 'node:http'
import { connect, createServer } from 'node:net'
import { resolve } from 'node:path'
import { DEV_DB, startDb } from './db'
import type { RunningDb } from './db'
import { smokeRefusal } from './smoke-guard'

try {
  process.loadEnvFile()
} catch {
  // Sem .env: valem as variáveis do ambiente.
}

const DEV_COOKIE = 'af_dev_session'
const APP_COOKIE = 'af_session'
const MARCAS_DE_ERRO = ['__next_error__', 'Application error', /Digest: \d+/]

/** Páginas pedidas. `{conta}` vira o id da primeira conta do seed; `{cliente}` e `{profissional}`, o primeiro cliente e o primeiro profissional dela. Acrescente aqui as telas novas de cada tarefa. */
const PAGINAS = [
  '/',
  '/contas',
  '/contas?search=x&status=ACTIVE',
  '/contas?search=%00',
  '/contas/nova',
  '/contas/{conta}',
  '/contas/{conta}?suporte=__proto__&faltou=constructor',
  '/contas/{conta}/marca',
  '/contas/{conta}/modulos',
  '/contas/{conta}/regras',
  '/contas/{conta}/equipe',
  '/contas/{conta}/integracoes',
  '/contas/{conta}/cobranca',
  '/contas/{conta}/auditoria',
  '/cobranca',
  '/cobranca?aba=mensalidades',
  '/cobranca?aba=planos',
  '/cobranca?aba=mensalidades&filtro=vencidas&kpi=overdue&status=OVERDUE&forma=PIX&de=2026-01-01&ate=2026-12-31&busca=a',
  '/cobranca?aba=mensalidades&de=lixo&cursor=lixo',
  '/cobranca?aba=mensalidades&status=__proto__&forma=constructor&kpi=%00&filtro=__proto__',
  '/cobranca?aba=suspensao',
  '/cobranca?aba=__proto__',
  '/auditoria/sistema',
  '307 /sistema',
  '307 /sistema/google',
  '307 /sistema/asaas',
  '/configuracoes',
  '/configuracoes/google',
  '/configuracoes/asaas',
  '/auditoria',
  '/auditoria?de=2026-11-01&ate=2026-11-10&ator=PLATFORM_ADMIN&acao=business.status_changed',
  '/auditoria?de=2026-01-01&ate=2026-12-31',
  '/auditoria?de=lixo&cursor=lixo',
  '/auditoria?acao=%00',
  '/auditoria?ator=ROOT',
  '/auditoria?conta=nao-existe',
  '/admins',
  '/perfil',
  '/vitrine',
]

/** Páginas do painel do negócio, pedidas como o dono da conta de demonstração. Acrescente aqui as telas novas de cada tarefa. */
const PAGINAS_PAINEL = [
  '/painel',
  '/painel/agenda',
  '/painel/agenda?visao=dia&data=2026-11-17',
  '/painel/agenda?visao=semana',
  '/painel/agenda?visao=semana&data=2026-11-17&profissional=nao-existe',
  '/painel/agenda?data=lixo&visao=%00&acao=marcar',
  '/painel/agenda?acao=bloquear',
  '/painel/agenda?data=9999-12-31',
  '/painel/agenda?data=0000-01-01&visao=semana',
  '/painel/servicos',
  '/painel/servicos?situacao=arquivados',
  '/painel/clientes',
  '/painel/clientes?search=a&situacao=arquivados',
  '/painel/clientes?search=ab%00&cursor=nao-existe',
  '/painel/clientes/novo',
  '/painel/clientes/{cliente}',
  '/painel/equipe',
  '/painel/equipe/novo',
  '/painel/equipe/{profissional}',
  '/painel/equipe/{profissional}?aba=servicos',
  '/painel/equipe/{profissional}?aba=expediente',
  '/painel/equipe/{profissional}?aba=bloqueios',
  '/painel/equipe/{profissional}?aba=acesso&foto=ok',
  '/painel/relatorios',
  '/painel/relatorios?atalho=hoje',
  '/painel/relatorios?atalho=7dias',
  '/painel/relatorios?atalho=mes-passado',
  '/painel/relatorios?de=2026-01-01&ate=2026-11-17',
  '/painel/relatorios?de=2020-01-01&ate=2026-11-17',
  '/painel/relatorios?de=lixo&ate=%00&profissional=nao-existe&servico=nao-existe&cursor=nao-existe',
  '/painel/comecar',
  '/painel/comecar?passo=loja',
  '/painel/comecar?passo=marca',
  '/painel/comecar?passo=animais',
  '/painel/comecar?passo=servicos',
  '/painel/comecar?passo=expediente',
  '/painel/comecar?passo=equipe',
  '/painel/comecar?passo=link',
  '/painel/comecar?passo=nao-existe',
  '/painel/configuracoes',
  '/painel/configuracoes?secao=negocio',
  '/painel/configuracoes?secao=aparencia&logo=ok',
  '/painel/configuracoes?secao=agenda',
  '/painel/configuracoes?secao=fechamentos',
  '/painel/configuracoes?secao=avisos',
  '/painel/configuracoes?secao=termos',
  '/painel/configuracoes?secao=perfil',
  '/painel/configuracoes?secao=nao-existe',
]

/** Páginas da entrada e da área do cliente no host do app, pedidas como o dono da conta de demonstração (`{slug}` é a loja dele). */
const PAGINAS_APP = [
  '307 /entrar',
  '307 /entrar?senha=nova',
  '/esqueci-a-senha',
  '/redefinir-senha/x',
  '/convite/x',
  '/{slug}',
  '/{slug}/entrar',
  '/{slug}/cadastro',
  '/nao-existe',
  '/conta',
]

/** Páginas da loja SEM sessão, no host do app: a vitrine e a entrada abrem; a área do cliente leva à entrada (307). Um número antes do caminho é o status esperado. */
const PAGINAS_ANONIMO = [
  '/{slug}',
  '/{slug}/entrar',
  '/{slug}/cadastro',
  '307 /{slug}/agendar',
  '307 /{slug}/horarios',
  '307 /{slug}/pets',
  '307 /{slug}/boas-vindas',
  '/nao-existe',
  // Página pública de pagamento: token que não existe, token malformado e (se a conta de demonstração ainda não cobra) um link com mensalidade a pagar.
  '/pagar/0123456789abcdef0123456789abcdef',
  '/pagar/token-malformado',
  '/pagar/{tokenPagar}',
]

/** Páginas da área do cliente, pedidas como um cliente temporário da conta de demonstração (com um pet, se a conta é de pet shop). */
const PAGINAS_CLIENTE = [
  '/{slug}',
  '/{slug}/agendar',
  '/{slug}/agendar?servicos=lixo&pet=lixo&profissional=lixo',
  '/{slug}/horarios',
  '/{slug}/horarios?ver=anteriores',
  '/{slug}/horarios?ver=anteriores&depois=lixo',
  '/{slug}/pets',
  '/{slug}/pets?arquivados=1',
  '/{slug}/pets/{pet}',
  '/{slug}/boas-vindas?novo=1',
  '/{slug}/premios',
  '/{slug}/premios/extrato',
  '/{slug}/loja',
  '/{slug}/loja/carrinho',
  '/{slug}/loja/enderecos',
  '/{slug}/loja/pedidos',
  '/{slug}/mais',
  '/{slug}/mais/excluir',
]

/** Páginas dos módulos, pedidas como o dono da conta com TODOS os módulos ligados. Cada tarefa de módulo acrescenta as suas. */
const PAGINAS_MODULOS: string[] = [
  '/painel/banners',
  '/painel/banners/novo',
  '/painel/banners/{banner}',
  '/painel/fidelidade',
  '/painel/fidelidade?aba=resgates',
  '/painel/fidelidade?aba=clube',
  '/painel/fidelidade?aba=ajustes',
  '/painel/fidelidade/premios/novo',
  '/painel/fidelidade/premios/{premio}',
  '/painel/loja',
  '/painel/loja?aba=pedidos',
  '/painel/loja?aba=pedidos&situacao=a-entregar&search=1',
  '/painel/loja/pedidos/{pedido}',
  '/painel/loja?aba=produtos&search=a',
  '/painel/loja?aba=produtos&situacao=arquivados&categoria=nao-existe&cursor=nao-existe',
  '/painel/loja?aba=categorias',
  '/painel/loja?aba=configuracoes',
  '/painel/loja/produtos/novo',
  '/painel/loja/produtos/{produto}',
]

/** Páginas de módulo que, com a Loja desligada, precisam responder 404. As de Fidelidade e Banners só entram na lista quando a tela existe. */
const PAGINAS_LOJA_DESLIGADA = ['/painel/fidelidade', '/painel/banners', '/painel/loja']
const SEM_LOJA_404 = new Set(['/painel/loja'])

type Resposta = { status: number; corpo: string }

/**
 * Com `loading.tsx`, a página começa a ser enviada antes de o servidor decidir: um `redirect()` ou `notFound()` depois disso sai
 * com 200 e a decisão vai no corpo (`NEXT_REDIRECT;…;307;` ou `NEXT_HTTP_ERROR_FALLBACK;404`). Conta como o status que o Next daria.
 */
function statusEfetivo(status: number, corpo: string): number {
  if (status !== 200) return status
  const desvio = /NEXT_REDIRECT;[a-z]+;[^;]*;(\d{3});/.exec(corpo)
  if (desvio) return Number(desvio[1])
  const falha = /NEXT_HTTP_ERROR_FALLBACK;(\d{3})/.exec(corpo)
  return falha ? Number(falha[1]) : status
}

function pedir(porta: number, host: string, caminho: string, cookie: string): Promise<Resposta> {
  return new Promise((ok, falhou) => {
    const req = request({ host: '127.0.0.1', port: porta, path: caminho, headers: { host, cookie } }, (res) => {
      const partes: Buffer[] = []
      res.on('data', (p: Buffer) => partes.push(p))
      res.on('end', () => {
        const corpo = Buffer.concat(partes).toString('utf8')
        ok({ status: statusEfetivo(res.statusCode ?? 0, corpo), corpo })
      })
    })
    req.on('error', falhou)
    req.setTimeout(60_000, () => req.destroy(new Error('sem resposta em 60 s')))
    req.end()
  })
}

function portaOcupada(porta: number): Promise<boolean> {
  return new Promise((ok) => {
    const s = connect({ port: porta, host: '127.0.0.1' })
    s.on('connect', () => {
      s.destroy()
      ok(true)
    })
    s.on('error', () => ok(false))
  })
}

function portaLivre(): Promise<number> {
  return new Promise((ok, falhou) => {
    const s = createServer()
    s.on('error', falhou)
    s.listen(0, '127.0.0.1', () => {
      const porta = (s.address() as { port: number }).port
      s.close(() => ok(porta))
    })
  })
}

function rodar(comando: string, args: string[], env: NodeJS.ProcessEnv): Promise<void> {
  return new Promise((ok, falhou) => {
    const filho = spawn(comando, args, { env, stdio: 'inherit' })
    filho.on('error', falhou)
    filho.on('exit', (c) => (c === 0 ? ok() : falhou(new Error(`${args.join(' ')} terminou com código ${c}.`))))
  })
}

/** Uma limpeza falhou (por exemplo, restaurar os módulos da conta): o script termina com erro em vez de engolir a falha. */
let limpezaFalhou = false
function avisarFalhaDeLimpeza(err: unknown): void {
  limpezaFalhou = true
  console.error(`ATENÇÃO: a limpeza da fumaça falhou e o banco pode ter ficado alterado (módulos da conta de demonstração ou sessões): ${err instanceof Error ? err.message : String(err)}`)
}

const dormir = (ms: number) => new Promise((ok) => setTimeout(ok, ms))

async function main(): Promise<number> {
  let db: RunningDb | null = null
  let servidor: ChildProcess | null = null
  let limpar: (() => Promise<void>) | null = null
  let encerrado = false
  // O mesmo encerramento para o fim normal e para Ctrl+C/SIGTERM: apaga a sessão e encerra o que este script subiu.
  const encerrar = async (): Promise<void> => {
    if (encerrado) return
    encerrado = true
    if (servidor && !servidor.killed) servidor.kill('SIGTERM')
    if (limpar) await limpar().catch(avisarFalhaDeLimpeza)
    if (db) await db.stop().catch(() => undefined)
  }
  for (const sinal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(sinal, () => {
      void encerrar().finally(() => process.exit(130))
    })
  }
  try {
    // Antes de qualquer escrita: só em banco local e fora de produção.
    const recusa = smokeRefusal(process.env)
    if (recusa) throw new Error(recusa)
    // Banco: se a 54329 está ocupada, é o banco de desenvolvimento de outra pessoa; usa sem encerrar.
    const ocupada = await portaOcupada(DEV_DB.port)
    let url = process.env.DATABASE_URL || `postgres://agendaflui:agendaflui@localhost:${DEV_DB.port}/${DEV_DB.database}`
    if (!ocupada) {
      db = await startDb(DEV_DB)
      url = db.url
    }
    process.env.DATABASE_URL = url
    const recusaFinal = smokeRefusal({ NODE_ENV: process.env.NODE_ENV, DATABASE_URL: url })
    if (recusaFinal) throw new Error(recusaFinal)
    const env = { ...process.env, DATABASE_URL: url }
    if (db) await rodar('npx', ['prisma', 'migrate', 'deploy'], env)

    const { prisma } = await import('../src/server/db/client')
    const { hashToken, generateToken } = await import('../src/server/auth/tokens')
    const { addDays, addMinutes, localToDbDate, todayIn } = await import('../src/server/time')
    if (db) {
      const { seed } = await import('../prisma/seed')
      if ((await prisma.business.count()) === 0) await seed(prisma, process.env)
    }
    const admin = await prisma.platformAdmin.findFirst({ where: { active: true }, select: { id: true } })
    const conta = await prisma.business.findFirst({ orderBy: { createdAt: 'asc' }, select: { id: true, slug: true, niche: true } })
    if (!admin || !conta) throw new Error('O banco não tem admin nem conta de demonstração. Rode `npm run dev` uma vez para criar o seed.')

    const dono = await prisma.membership.findFirst({
      where: { businessId: conta.id, role: 'OWNER', active: true, business: { status: 'ACTIVE' } },
      select: { userId: true },
    })
    if (!dono) throw new Error('A conta de demonstração não tem um dono ativo. Rode `npm run dev` uma vez para criar o seed.')

    // Cada sessão registra a própria limpeza logo depois de criada: se a segunda falhar, a primeira ainda é apagada.
    const limpezas: (() => Promise<void>)[] = []
    limpar = async () => {
      for (const l of limpezas.reverse()) await l().catch(avisarFalhaDeLimpeza)
      await prisma.$disconnect()
    }
    const { token, hash } = generateToken()
    const sessao = await prisma.platformSession.create({ data: { adminId: admin.id, tokenHash: hash, expiresAt: addMinutes(new Date(), 30) } })
    limpezas.push(async () => {
      await prisma.platformSession.deleteMany({ where: { id: sessao.id, tokenHash: hashToken(token) } })
    })
    const membro = generateToken()
    const sessaoMembro = await prisma.session.create({
      data: { userId: dono.userId, activeBusinessId: conta.id, tokenHash: membro.hash, expiresAt: addMinutes(new Date(), 30) },
    })
    limpezas.push(async () => {
      await prisma.session.deleteMany({ where: { id: sessaoMembro.id, tokenHash: hashToken(membro.token) } })
    })

    const porta = await portaLivre()
    const host = `dev.localhost:${porta}`
    servidor = spawn(process.execPath, [resolve('node_modules/next/dist/bin/next'), 'start', '-p', String(porta)], {
      env: { ...env, DEV_HOST: host, APP_HOST: `app.localhost:${porta}`, WORKER_ENABLED: 'false' },
      stdio: ['ignore', 'ignore', 'inherit'],
    })
    let encerrou = false
    servidor.on('exit', () => {
      encerrou = true
    })
    for (let i = 0; ; i++) {
      if (encerrou) throw new Error('O servidor encerrou antes de responder. Rode `npm run build` e tente de novo.')
      if (i > 120) throw new Error('O servidor não respondeu em 60 s.')
      if (await portaOcupada(porta)) break
      await dormir(500)
    }

    // Os módulos da conta mudam só durante a fumaça e voltam ao valor de antes no fim (inclusive se o script cair).
    const antes = await prisma.businessModules.findUnique({ where: { businessId: conta.id } })
    const ligar = (data: { loyalty: boolean; banners: boolean; store: boolean }) =>
      prisma.businessModules.upsert({ where: { businessId: conta.id }, create: { businessId: conta.id, ...data }, update: data })
    limpezas.push(async () => {
      if (antes) await ligar({ loyalty: antes.loyalty, banners: antes.banners, store: antes.store })
      else await prisma.businessModules.deleteMany({ where: { businessId: conta.id } })
    })
    await ligar({ loyalty: true, banners: true, store: true })

    const cliente = await prisma.customer.findFirst({ where: { businessId: conta.id }, orderBy: { createdAt: 'asc' }, select: { id: true } })
    const profissional = await prisma.professional.findFirst({ where: { businessId: conta.id }, orderBy: { createdAt: 'asc' }, select: { id: true } })
    // Um prêmio de demonstração para a ficha; sai ao fim, junto com as sessões.
    const premio = await prisma.prize.create({ data: { businessId: conta.id, name: 'Prêmio da fumaça', costPoints: 50 }, select: { id: true } })
    limpezas.push(async () => {
      await prisma.prize.deleteMany({ where: { id: premio.id } })
    })
    // Um banner de demonstração (inativo, sem imagem) para a ficha; sai ao fim, junto com as sessões.
    const banner = await prisma.banner.create({ data: { businessId: conta.id, title: 'Banner da fumaça' }, select: { id: true } })
    limpezas.push(async () => {
      await prisma.banner.deleteMany({ where: { id: banner.id } })
    })
    // Um produto de demonstração para a ficha; sai ao fim, junto com as sessões.
    const produto = await prisma.product.create({ data: { businessId: conta.id, name: 'Produto da fumaça', priceCents: 1990, stock: 3 }, select: { id: true } })
    limpezas.push(async () => {
      await prisma.product.deleteMany({ where: { id: produto.id } })
    })
    // Um pedido de demonstração (aguardando pagamento) para a ficha; sai ao fim, junto com as sessões.
    const pedido = cliente
      ? await (async () => {
          const ultimo = await prisma.order.aggregate({ where: { businessId: conta.id }, _max: { number: true } })
          const criado = await prisma.order.create({
            data: {
              businessId: conta.id,
              number: (ultimo._max.number ?? 1000) + 1,
              customerId: cliente.id,
              deliveryMethod: 'PICKUP',
              itemsCents: 1990,
              totalCents: 1990,
              expiresAt: addMinutes(new Date(), 60),
              items: { create: { businessId: conta.id, productId: produto.id, name: 'Produto da fumaça', unitPriceCents: 1990, quantity: 1, totalCents: 1990, position: 1 } },
            },
            select: { id: true },
          })
          limpezas.push(async () => {
            await prisma.order.deleteMany({ where: { id: criado.id } })
          })
          return criado
        })()
      : null
    // O começo do dono só abre com a linha de progresso (contas do seed não têm): cria uma temporária, se faltar, com o passo a
    // passo já terminado para o Início abrir (com a lista do que falta) em vez de levar ao começo.
    if ((await prisma.onboardingProgress.count({ where: { businessId: conta.id } })) === 0) {
      const progresso = await prisma.onboardingProgress.create({ data: { businessId: conta.id, wizardFinishedAt: new Date() }, select: { id: true } })
      limpezas.push(async () => {
        await prisma.onboardingProgress.deleteMany({ where: { id: progresso.id } })
      })
    }
    // Um cliente temporário (pessoa, cadastro, pet e sessão) para pedir a área do cliente; tudo sai ao fim.
    const sufixo = Date.now().toString(36)
    const pessoa = await prisma.user.create({
      data: { name: 'Cliente da fumaça', searchName: 'cliente da fumaca', email: `fumaca-${sufixo}@exemplo.test`, emailVerifiedAt: new Date() },
      select: { id: true, email: true },
    })
    limpezas.push(async () => {
      await prisma.user.deleteMany({ where: { id: pessoa.id } })
    })
    const clienteTemp = await prisma.customer.create({
      data: { businessId: conta.id, name: 'Cliente da fumaça', searchName: 'cliente da fumaca', email: pessoa.email, userId: pessoa.id, linkedAt: new Date(), origin: 'APP' },
      select: { id: true },
    })
    limpezas.push(async () => {
      await prisma.pet.deleteMany({ where: { customerId: clienteTemp.id } })
      await prisma.customer.deleteMany({ where: { id: clienteTemp.id } })
    })
    const petTemp =
      conta.niche === null
        ? null
        : await prisma.pet.create({
            data: { businessId: conta.id, customerId: clienteTemp.id, name: 'Thor da fumaça', searchName: 'thor da fumaca', species: 'DOG', size: 'MEDIUM' },
            select: { id: true },
          })
    const sessaoCliente = generateToken()
    const registroCliente = await prisma.session.create({
      data: { userId: pessoa.id, customerBusinessId: conta.id, tokenHash: sessaoCliente.hash, expiresAt: addMinutes(new Date(), 30) },
    })
    limpezas.push(async () => {
      await prisma.session.deleteMany({ where: { id: registroCliente.id, tokenHash: hashToken(sessaoCliente.token) } })
    })
    // Link de pagamento temporário na conta de demonstração, com o PIX já guardado (a página não chama o Asaas). Se a conta já cobra, pula.
    let tokenPagar: string | null = null
    if ((await prisma.billingCustomer.count({ where: { businessId: conta.id } })) === 0) {
      const publico = randomBytes(16).toString('hex')
      const venc = localToDbDate(addDays(todayIn('America/Sao_Paulo'), 3))
      await prisma.billingCustomer.create({ data: { businessId: conta.id, environment: 'SANDBOX', asaasCustomerId: `cus_fumaca_${sufixo}`, document: '00000000000', publicToken: publico } })
      const assinatura = await prisma.billingSubscription.create({ data: { businessId: conta.id, status: 'ACTIVE', valueCents: 9900, firstDueDate: venc, method: 'PIX' } })
      await prisma.billingPayment.create({
        data: { businessId: conta.id, subscriptionId: assinatura.id, asaasPaymentId: `pay_fumaca_${sufixo}`, dueDate: venc, originalDueDate: venc, valueCents: 9900, status: 'PENDING', billingType: 'PIX', pixPayload: '00020126fumaca' },
      })
      limpezas.push(async () => {
        await prisma.billingPayment.deleteMany({ where: { businessId: conta.id } })
        await prisma.billingSubscription.deleteMany({ where: { businessId: conta.id } })
        await prisma.billingCustomer.deleteMany({ where: { businessId: conta.id } })
      })
      tokenPagar = publico
    }
    let falhas = 0
    let pulados = 0
    const hostPainel = `app.localhost:${porta}`
    const lotes = [
      { host, cookie: `${DEV_COOKIE}=${token}`, paginas: PAGINAS, rotulo: 'dev' },
      { host: hostPainel, cookie: `${APP_COOKIE}=${membro.token}`, paginas: PAGINAS_APP, rotulo: 'app' },
      { host: hostPainel, cookie: `${APP_COOKIE}=${membro.token}`, paginas: PAGINAS_PAINEL, rotulo: 'painel' },
      { host: hostPainel, cookie: `${APP_COOKIE}=${membro.token}`, paginas: PAGINAS_MODULOS, rotulo: 'módulos' },
      { host: hostPainel, cookie: '', paginas: PAGINAS_ANONIMO, rotulo: 'loja' },
      { host: hostPainel, cookie: `${APP_COOKIE}=${sessaoCliente.token}`, paginas: PAGINAS_CLIENTE, rotulo: 'cliente' },
    ]
    for (const lote of lotes) {
      for (const item of lote.paginas) {
        const partes = /^(\d{3}) (.+)$/.exec(item)
        const modelo = partes ? (partes[2] ?? item) : item
        // Loja sem nicho não tem pets nem quiz: essas telas levam de volta ao Início da loja.
        const semPets = lote.rotulo === 'cliente' && conta.niche === null && /^\/\{slug\}\/(pets|boas-vindas)/.test(modelo)
        const esperado = partes ? Number(partes[1]) : semPets ? 307 : 200
        const caminho = modelo.replace('{pet}', petTemp?.id ?? '').replace('{conta}', conta.id).replace('{cliente}', cliente?.id ?? '').replace('{profissional}', profissional?.id ?? '').replace('{banner}', banner.id).replace('{produto}', produto.id).replace('{pedido}', pedido?.id ?? '').replace('{premio}', premio.id).replace('{slug}', conta.slug).replace('{tokenPagar}', tokenPagar ?? '')
        const faltaRegistro =
          (modelo.includes('{cliente}') && !cliente) || (modelo.includes('{profissional}') && !profissional) || (modelo.includes('{pedido}') && !pedido) || (modelo.includes('{pet}') && !petTemp) || (modelo.includes('{tokenPagar}') && !tokenPagar) || caminho.includes('//') || (modelo !== '/' && caminho.endsWith('/'))
        if (faltaRegistro) {
          pulados++
          console.log(`PULOU      ${lote.rotulo} ${modelo}  (o seed não tem esse registro)`)
          continue
        }
        let linha: string
        try {
          const r = await pedir(porta, lote.host, caminho, lote.cookie)
          // Redirecionamento e 404 trazem a marca de erro do Next no corpo por natureza; só a página que abre é conferida.
          const marca = r.status >= 300 ? undefined : MARCAS_DE_ERRO.find((m) => (typeof m === 'string' ? r.corpo.includes(m) : m.test(r.corpo)))
          const bom = r.status === esperado && marca === undefined
          if (!bom) falhas++
          linha = `${bom ? 'OK   ' : 'FALHA'} ${String(r.status)} ${lote.rotulo} ${modelo}${marca ? `  (marca de erro: ${String(marca)})` : ''}`
        } catch (err) {
          falhas++
          linha = `FALHA --- ${lote.rotulo} ${modelo}  (${err instanceof Error ? err.message : 'erro'})`
        }
        console.log(linha)
      }
    }

    // Conta com a Loja desligada: a página da Loja some (404). As outras só não podem quebrar.
    await ligar({ loyalty: true, banners: true, store: false })
    for (const caminho of PAGINAS_LOJA_DESLIGADA) {
      const esperado = SEM_LOJA_404.has(caminho) ? 404 : null
      let linha: string
      try {
        const r = await pedir(porta, hostPainel, caminho, `${APP_COOKIE}=${membro.token}`)
        const bom = esperado === null ? r.status < 500 : r.status === esperado
        if (!bom) falhas++
        linha = `${bom ? 'OK   ' : 'FALHA'} ${String(r.status)} sem-loja ${caminho}${esperado === null ? '' : `  (esperava ${String(esperado)})`}`
      } catch (err) {
        falhas++
        linha = `FALHA --- sem-loja ${caminho}  (${err instanceof Error ? err.message : 'erro'})`
      }
      console.log(linha)
    }
    const total = PAGINAS.length + PAGINAS_APP.length + PAGINAS_PAINEL.length + PAGINAS_MODULOS.length + PAGINAS_ANONIMO.length + PAGINAS_CLIENTE.length + PAGINAS_LOJA_DESLIGADA.length - pulados
    const aviso = pulados > 0 ? ` (${pulados} puladas por falta de registro no seed)` : ''
    console.log(falhas === 0 ? `\nFumaça: ${total} páginas responderam o esperado sem marca de erro${aviso}.` : `\nFumaça: ${falhas} de ${total} páginas falharam${aviso}.`)
    return falhas === 0 ? 0 : 1
  } finally {
    await encerrar()
  }
}

// Sem process.exit: o banco embutido precisa terminar o desligamento por conta própria.
main().then(
  (codigo) => {
    process.exitCode = limpezaFalhou ? 1 : codigo
  },
  (err: unknown) => {
    console.error(err instanceof Error ? err.message : String(err))
    process.exitCode = 1
  },
)
