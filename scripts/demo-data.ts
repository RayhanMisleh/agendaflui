/**
 * Dados fixos e planejamento puro (sem banco, sem relógio) da loja de demonstração do comando `npm run demo:create`
 * ("Vila dos Bichos Pet Shop", Curitiba). Tudo é fictício: nomes, telefones, e-mails e pets. Datas entram como parâmetro
 * (nunca `new Date()` aqui). As fotos de cada coisa ficam em `scripts/demo-fotos/` e são citadas pelo nome do arquivo (sem a extensão).
 */
import type { PetCoat, PetSize, PetSpecies, PriceVariant } from '../src/server/db/generated/client'
import { variantOfPet } from '../src/server/niches'
import type { ServiceIconName } from '../src/shared/service-icons'
import { DEMO_MARCA } from './demo-brand'
import { addDays, minuteToInstant, weekdayOf, WEEKDAYS, type Weekday } from '../src/server/time'

export const DEMO_SLUG = 'vila-dos-bichos'
export const DEMO_NOME = DEMO_MARCA.nome
/**
 * Todo e-mail fictício da loja usa este domínio. O TLD `.example` é reservado (RFC 2606) e nunca recebe correio; além disso o
 * agendador e o envio de e-mails recusam qualquer endereço `.example` (`isUndeliverableAddress`), inclusive os avisos gerados depois.
 */
const DOMINIO = 'vila-dos-bichos.example'
export const demoEmail = (apelido: string): string => `${apelido}@${DOMINIO}`

export const DEMO_DONO = { nome: 'Eduardo Bittencourt', email: demoEmail('eduardo.bittencourt') } as const
export const DEMO_GERENTE = { nome: 'Cláudia Ferraz', email: demoEmail('claudia.ferraz') } as const
export const DEMO_CONTATO = {
  email: demoEmail('contato'),
  phone: '(41) 3555-0142',
  addressLine: 'Av. Sete de Setembro, 3150, Batel',
  postalCode: '80230010',
  city: 'Curitiba',
  state: 'PR',
} as const
/** O telefone do cliente de índice `n` (fictício, mas bem formatado). */
export const demoTelefone = (n: number): string => `(41) 99555-${String(100 + n).padStart(4, '0')}`

type Faixa = { startMin: number; endMin: number }
export type Expediente = Partial<Record<Weekday, Faixa[]>>

const manha = { startMin: 480, endMin: 720 }
const tarde = { startMin: 810, endMin: 1080 }

type PrecoDeVariante = { priceCents: number; durationMin: number }
export type DemoServico = {
  nome: string
  descricao: string
  icone: ServiceIconName
  /** Preço e tempo por porte (`BY_VARIANT`), na ordem pequeno, médio, grande, gigante e gato. */
  precos: readonly [PrecoDeVariante, PrecoDeVariante, PrecoDeVariante, PrecoDeVariante, PrecoDeVariante]
  foto: string
}

const v = (priceCents: number, durationMin: number): PrecoDeVariante => ({ priceCents, durationMin })
const VARIANTES: readonly PriceVariant[] = ['DOG_SMALL', 'DOG_MEDIUM', 'DOG_LARGE', 'DOG_GIANT', 'CAT']

/** 0 Banho, 1 Banho e tosa, 2 Tosa higiênica, 3 Hidratação, 4 Corte de unhas, 5 Escovação de dentes. */
export const DEMO_SERVICOS: DemoServico[] = [
  { nome: 'Banho', descricao: 'Banho com shampoo neutro, secagem e perfume suave.', icone: 'bath', precos: [v(6000, 60), v(7500, 60), v(9500, 90), v(12000, 120), v(7500, 60)], foto: 'servico-banho' },
  { nome: 'Banho e tosa', descricao: 'Banho completo e tosa na máquina ou na tesoura, do jeito que o seu pet gosta.', icone: 'scissors', precos: [v(9000, 90), v(11000, 120), v(14000, 150), v(18000, 180), v(13000, 120)], foto: 'servico-banho-tosa' },
  { nome: 'Tosa higiênica', descricao: 'Pelos aparados na barriga, nas patas e na região íntima.', icone: 'brush', precos: [v(4500, 30), v(5500, 45), v(6500, 45), v(8000, 60), v(5500, 45)], foto: 'servico-tosa-higienica' },
  { nome: 'Hidratação', descricao: 'Máscara de hidratação para um pelo macio e brilhante.', icone: 'droplets', precos: [v(4000, 30), v(5000, 30), v(6000, 45), v(7500, 45), v(5000, 30)], foto: 'servico-hidratacao' },
  { nome: 'Corte de unhas', descricao: 'Corte e lixa das unhas, com todo o cuidado.', icone: 'paw-print', precos: [v(2500, 15), v(2500, 15), v(3000, 15), v(3500, 20), v(3000, 15)], foto: 'servico-unhas' },
  { nome: 'Escovação de dentes', descricao: 'Escovação e remoção do tártaro leve, para um hálito melhor.', icone: 'smile', precos: [v(3500, 20), v(4000, 20), v(4500, 25), v(5500, 30), v(4000, 20)], foto: 'servico-dentes' },
]

/** Pontos de fidelidade: um por R$ 5,00 do preço do porte médio. */
export const pontosDoServico = (s: DemoServico): number => Math.round(s.precos[1].priceCents / 100 / 5)

/** Preço e tempo do serviço para o porte. */
export function precoDoServico(s: DemoServico, variante: PriceVariant): PrecoDeVariante {
  return s.precos[VARIANTES.indexOf(variante)] ?? s.precos[1]
}
/** O porte de cada linha de `DemoServico.precos`. */
export const VARIANTES_DE_PRECO = VARIANTES

export type DemoProfissional = {
  nome: string
  apelido: string
  bio: string
  comissaoBps: number
  foto: string
  /** Índices em `DEMO_SERVICOS`. */
  servicos: number[]
  expediente: Expediente
  /** Combinações de serviços (índices) que ele costuma atender. */
  combinacoes: number[][]
  /** Índices em `DEMO_UNIDADES` onde atende; o primeiro é a unidade das marcações do roteiro. */
  unidades: number[]
}

/** As duas unidades da demonstração (a primeira é o endereço da loja). */
export const DEMO_UNIDADES = [
  { nome: 'Batel', addressLine: 'Av. Sete de Setembro, 3150, Batel', city: 'Curitiba', state: 'PR', postalCode: '80230010', phone: '(41) 3555-0142' },
  { nome: 'Água Verde', addressLine: 'Av. Água Verde, 1820, Água Verde', city: 'Curitiba', state: 'PR', postalCode: '80620200', phone: '(41) 3555-0187' },
] as const

export const DEMO_PROFISSIONAIS: DemoProfissional[] = [
  {
    nome: 'Fernanda Rocha',
    apelido: 'fernanda.rocha',
    bio: 'Cuida de banho e tosa há 9 anos, com jeito para pelo longo e filhotes.',
    comissaoBps: 4000,
    foto: 'pro-1',
    servicos: [0, 1, 2, 3, 4, 5],
    expediente: {
      MONDAY: [manha, tarde],
      TUESDAY: [manha, tarde],
      WEDNESDAY: [manha, tarde],
      THURSDAY: [manha, tarde],
      FRIDAY: [manha, tarde],
      SATURDAY: [{ startMin: 480, endMin: 780 }],
    },
    combinacoes: [[1], [1], [0], [2], [3], [1, 3], [0, 4], [2, 4], [0, 3], [0, 5]],
    unidades: [0],
  },
  {
    nome: 'Rafael Mendes',
    apelido: 'rafael.mendes',
    bio: 'Banhista paciente, ótimo com os mais agitados e com filhotes.',
    comissaoBps: 3500,
    foto: 'pro-2',
    servicos: [0, 3, 4, 5],
    expediente: {
      TUESDAY: [{ startMin: 540, endMin: 720 }, { startMin: 810, endMin: 1140 }],
      WEDNESDAY: [{ startMin: 540, endMin: 720 }, { startMin: 810, endMin: 1140 }],
      THURSDAY: [{ startMin: 540, endMin: 720 }, { startMin: 810, endMin: 1140 }],
      FRIDAY: [{ startMin: 540, endMin: 720 }, { startMin: 810, endMin: 1140 }],
      SATURDAY: [{ startMin: 540, endMin: 840 }],
    },
    combinacoes: [[0], [0], [0, 4], [3], [0, 5], [4], [4, 5]],
    unidades: [1],
  },
  {
    nome: 'Juliana Prado',
    apelido: 'juliana.prado',
    bio: 'Apaixonada por gatos: atende com calma e sem pressa.',
    comissaoBps: 4500,
    foto: 'pro-3',
    servicos: [0, 1, 2, 4, 5],
    expediente: {
      MONDAY: [manha, { startMin: 810, endMin: 1020 }],
      WEDNESDAY: [manha, { startMin: 810, endMin: 1020 }],
      THURSDAY: [manha, { startMin: 810, endMin: 1020 }],
      FRIDAY: [manha, { startMin: 810, endMin: 1020 }],
      SATURDAY: [{ startMin: 480, endMin: 780 }],
    },
    combinacoes: [[0], [2], [1], [0, 4], [2, 5], [1, 4], [4]],
    unidades: [0, 1],
  },
  {
    nome: 'Thiago Weber',
    apelido: 'thiago.weber',
    bio: 'Cuida dos cães grandes e de pelo volumoso, no banho e na tosa.',
    comissaoBps: 4000,
    foto: 'pro-4',
    servicos: [0, 1, 2, 3],
    expediente: {
      TUESDAY: [manha, tarde],
      WEDNESDAY: [manha, tarde],
      THURSDAY: [manha, tarde],
      FRIDAY: [manha, tarde],
      SATURDAY: [{ startMin: 480, endMin: 780 }],
    },
    combinacoes: [[0], [1], [1], [0, 3], [2], [0, 2], [3]],
    unidades: [1],
  },
]

export type DemoPet = {
  nome: string
  especie: PetSpecies
  /** Só cães têm porte. */
  porte: PetSize | null
  raca: string
  pelagem: PetCoat
  cuidados?: string
  /** Foto em `scripts/demo-fotos/` (sem a extensão); sem ela o pet fica sem foto. */
  foto?: string
}

export type DemoCliente = {
  nome: string
  /** Vira o e-mail `<apelido>@vila-dos-bichos.example` de quem tem conta; clientes de balcão não têm pessoa. */
  apelido: string
  /** `true` = cliente com conta (ligado a uma pessoa); `false` = cliente de balcão. */
  conta: boolean
  /** O cliente principal: com ele o dono mostra o app. É sempre o último da lista (ver `DEMO_CLIENTE_PRINCIPAL`). */
  principal?: boolean
  clube?: boolean
  pets: DemoPet[]
}

/** 14 clientes: 8 com conta (o principal entre eles) e 6 de balcão; cães dos quatro portes e três gatos. O principal é o último. */
export const DEMO_CLIENTES: DemoCliente[] = [
  { nome: 'Patrícia Mendonça', apelido: 'patricia.mendonca', conta: true, clube: true, pets: [{ nome: 'Amora', especie: 'DOG', porte: 'SMALL', raca: 'Havanês', pelagem: 'LONG', foto: 'pet-6' }] },
  { nome: 'Gustavo Pinheiro', apelido: 'gustavo.pinheiro', conta: true, pets: [{ nome: 'Mel', especie: 'DOG', porte: 'SMALL', raca: 'Shih tzu', pelagem: 'LONG', cuidados: 'Tem medo de secador' }] },
  { nome: 'Carla Fontes', apelido: 'carla.fontes', conta: false, clube: true, pets: [{ nome: 'Pipoca', especie: 'DOG', porte: 'SMALL', raca: 'Poodle toy', pelagem: 'MEDIUM' }] },
  { nome: 'Rodrigo Kuhn', apelido: 'rodrigo.kuhn', conta: true, pets: [{ nome: 'Apolo', especie: 'DOG', porte: 'LARGE', raca: 'Weimaraner', pelagem: 'SHORT', foto: 'pet-3' }] },
  {
    nome: 'Simone Wagner',
    apelido: 'simone.wagner',
    conta: true,
    pets: [
      { nome: 'Luna', especie: 'CAT', porte: null, raca: 'Sem raça definida', pelagem: 'LONG', foto: 'pet-2' },
      { nome: 'Pérola', especie: 'CAT', porte: null, raca: 'Ragdoll', pelagem: 'LONG', cuidados: 'Idosa, manusear com calma' },
    ],
  },
  { nome: 'Márcio Zanetti', apelido: 'marcio.zanetti', conta: false, pets: [{ nome: 'Rex', especie: 'DOG', porte: 'LARGE', raca: 'Pastor alemão', pelagem: 'MEDIUM' }] },
  { nome: 'Larissa Kowalski', apelido: 'larissa.kowalski', conta: true, clube: true, pets: [{ nome: 'Fiona', especie: 'DOG', porte: 'SMALL', raca: 'Spitz alemão', pelagem: 'LONG' }] },
  { nome: 'Henrique Aragão', apelido: 'henrique.aragao', conta: false, pets: [{ nome: 'Duque', especie: 'DOG', porte: 'GIANT', raca: 'Rottweiler', pelagem: 'SHORT', cuidados: 'Dócil, mas desconfia de estranhos' }] },
  {
    nome: 'Isabela Quintana',
    apelido: 'isabela.quintana',
    conta: true,
    pets: [
      { nome: 'Lola', especie: 'DOG', porte: 'SMALL', raca: 'Lulu da Pomerânia', pelagem: 'LONG' },
      { nome: 'Tobias', especie: 'DOG', porte: 'MEDIUM', raca: 'Beagle', pelagem: 'SHORT' },
    ],
  },
  { nome: 'João Pedro Salles', apelido: 'joao.salles', conta: false, pets: [{ nome: 'Dobby', especie: 'DOG', porte: 'MEDIUM', raca: 'Schnauzer', pelagem: 'MEDIUM' }] },
  { nome: 'Karina Bastos', apelido: 'karina.bastos', conta: false, clube: true, pets: [{ nome: 'Nina', especie: 'DOG', porte: 'SMALL', raca: 'Maltês', pelagem: 'LONG', cuidados: 'Idosa' }] },
  { nome: 'Leandro Veloso', apelido: 'leandro.veloso', conta: true, pets: [{ nome: 'Simba', especie: 'DOG', porte: 'LARGE', raca: 'Chow chow', pelagem: 'LONG', cuidados: 'Tosa só na tesoura' }] },
  { nome: 'Mariana Teixeira', apelido: 'mariana.teixeira', conta: false, pets: [{ nome: 'Princesa', especie: 'DOG', porte: 'SMALL', raca: 'Lhasa apso', pelagem: 'LONG', cuidados: 'Alergia a perfume forte' }] },
  {
    nome: 'Camila Duarte',
    apelido: 'camila.duarte',
    conta: true,
    principal: true,
    clube: true,
    pets: [
      { nome: 'Thor', especie: 'DOG', porte: 'LARGE', raca: 'Golden retriever', pelagem: 'LONG', foto: 'pet-1' },
      { nome: 'Mingau', especie: 'CAT', porte: null, raca: 'Sem raça definida', pelagem: 'SHORT', foto: 'pet-5' },
      { nome: 'Zeca', especie: 'DOG', porte: 'SMALL', raca: 'Bulldog francês', pelagem: 'SHORT', foto: 'pet-4' },
    ],
  },
]
/** Posição do cliente principal em `DEMO_CLIENTES` (o último). */
export const DEMO_CLIENTE_PRINCIPAL = DEMO_CLIENTES.length - 1

/** O e-mail da pessoa de um cliente com conta (o do principal vem de `DEMO_CLIENTE_EMAIL`, se existir). */
export function emailDoCliente(c: DemoCliente, emailPrincipal: string | null): string {
  return c.principal === true && emailPrincipal !== null ? emailPrincipal : demoEmail(c.apelido)
}

/** O porte de preço de cada pet do cliente, na ordem de `pets`. */
export const variantesDoCliente = (c: DemoCliente): PriceVariant[] => c.pets.map((p) => variantOfPet({ species: p.especie, size: p.porte }))

/** Visita do cliente principal no passado (`dias` em relação à âncora, ajustado para quarta a sexta). */
export type VisitaFixa = { dias: number; minuto: number; profissional: number; servicos: number[]; pet: number }
export const PRINCIPAL_HISTORICO: VisitaFixa[] = [
  { dias: -27, minuto: 810, profissional: 3, servicos: [1], pet: 0 },
  { dias: -21, minuto: 540, profissional: 2, servicos: [0, 4], pet: 1 },
  { dias: -15, minuto: 570, profissional: 1, servicos: [0, 5], pet: 2 },
  { dias: -8, minuto: 540, profissional: 3, servicos: [0, 3], pet: 0 },
  { dias: -4, minuto: 600, profissional: 2, servicos: [4], pet: 1 },
]
/** A visita futura: o primeiro dia de quarta a sexta a partir de dois dias à frente, num destes horários (o primeiro que estiver livre). */
export const PRINCIPAL_FUTURO = { servicos: [0, 5], pet: 0, profissional: 0, horarios: [900, 840, 960, 600] } as const

const DIAS_DA_VISITA: readonly Weekday[] = ['WEDNESDAY', 'THURSDAY', 'FRIDAY']
/** A data mais próxima de `data`, para trás (`sentido` -1) ou para a frente (1), que cai de quarta a sexta e não é feriado. */
export function diaDeVisita(data: string, sentido: 1 | -1, fechados: readonly string[]): string {
  let d = data
  while (!DIAS_DA_VISITA.includes(weekdayOf(d)) || fechados.includes(d)) d = addDays(d, sentido)
  return d
}

export const DEMO_PREMIOS = [
  { nome: 'Petiscos sortidos', descricao: 'Um saquinho de biscoitos sortidos para o seu pet.', pontos: 60, estoque: 40, foto: 'premio-petisco' },
  { nome: 'Corte de unhas grátis', descricao: 'Corte de unhas na sua próxima visita.', pontos: 80, estoque: null, foto: 'premio-unhas' },
  { nome: 'Hidratação grátis', descricao: 'Uma hidratação de pelagem na sua próxima visita.', pontos: 150, estoque: null, foto: 'premio-hidratacao' },
  { nome: 'Banho grátis (porte pequeno)', descricao: 'Um banho completo para cães de porte pequeno.', pontos: 250, estoque: null, foto: 'premio-banho' },
] as const

/** Os três banners, todos no ar (o texto já vem na imagem). */
export const DEMO_BANNERS = [
  { titulo: 'Banho e tosa com carinho', foto: 'banner-1' },
  { titulo: 'Ração e petiscos', foto: 'banner-2' },
  { titulo: 'Junte pontos', foto: 'banner-3' },
] as const

export const DEMO_CATEGORIAS = ['Rações', 'Petiscos', 'Brinquedos', 'Higiene', 'Passeio e conforto'] as const

export const DEMO_PRODUTOS: {
  nome: string
  descricao: string
  categoria: number
  centavos: number
  promocao?: number
  estoque: number
  gramas: number
  foto: string
}[] = [
  { nome: 'Ração para cães adultos 10,1 kg', descricao: 'Receita de frango e arroz, para cães adultos de porte médio e grande.', categoria: 0, centavos: 18990, promocao: 16990, estoque: 24, gramas: 10100, foto: 'produto-racao-caes' },
  { nome: 'Ração para gatos adultos 3 kg', descricao: 'Receita de salmão, com taurina para a saúde do coração e da visão.', categoria: 0, centavos: 7490, estoque: 3, gramas: 3000, foto: 'produto-racao-gatos' },
  { nome: 'Biscoitos sortidos 500 g', descricao: 'Biscoitos crocantes em formato de osso, em vários sabores.', categoria: 1, centavos: 2490, estoque: 60, gramas: 500, foto: 'produto-petisco-natural' },
  { nome: 'Bolinha de tênis', descricao: 'Para buscar e devolver, até cansar.', categoria: 2, centavos: 890, estoque: 80, gramas: 60, foto: 'produto-bolinha' },
  { nome: 'Corda trançada com argola', descricao: 'Corda de algodão para cabo de guerra e para roer.', categoria: 2, centavos: 2490, estoque: 45, gramas: 150, foto: 'produto-corda' },
  { nome: 'Pelúcia mordedor com apito', descricao: 'Pelúcia macia e resistente, com apito dentro.', categoria: 2, centavos: 3490, promocao: 2990, estoque: 0, gramas: 140, foto: 'produto-pelucia' },
  { nome: 'Arranhador torre para gatos', descricao: 'Torre com sisal, esconderijo e vários níveis para subir.', categoria: 2, centavos: 21990, promocao: 18990, estoque: 2, gramas: 6500, foto: 'produto-arranhador' },
  { nome: 'Shampoo neutro 500 ml', descricao: 'Limpa sem ressecar. Pode ser usado com frequência.', categoria: 3, centavos: 3290, estoque: 40, gramas: 550, foto: 'produto-shampoo' },
  { nome: 'Escova removedora de pelos', descricao: 'Desembaraça e tira o pelo solto, sem machucar.', categoria: 3, centavos: 4990, estoque: 22, gramas: 180, foto: 'produto-escova' },
  { nome: 'Caminha listrada', descricao: 'Caminha macia com almofada. A capa sai para lavar na máquina.', categoria: 4, centavos: 12990, estoque: 15, gramas: 1800, foto: 'produto-manta' },
  { nome: 'Coleira de couro ajustável', descricao: 'Couro macio com fecho de metal e ajuste no pescoço.', categoria: 4, centavos: 5490, promocao: 4490, estoque: 28, gramas: 110, foto: 'produto-coleira' },
  { nome: 'Guia de nylon 1,5 m', descricao: 'Nylon reforçado, com alça acolchoada para a mão.', categoria: 4, centavos: 3990, estoque: 33, gramas: 130, foto: 'produto-guia' },
  { nome: 'Comedouro de cerâmica, 2 unidades', descricao: 'Dois potes pesados, que não escorregam e são fáceis de lavar.', categoria: 4, centavos: 4290, estoque: 18, gramas: 600, foto: 'produto-comedouro' },
  { nome: 'Bolsa de transporte', descricao: 'Para cães pequenos e gatos, com ventilação nas laterais.', categoria: 4, centavos: 12990, estoque: 6, gramas: 900, foto: 'produto-caixa-transporte' },
]

/** Dia (em relação a hoje, negativo = passado), hora do dia em minutos, cliente, itens e desfecho. */
export type DemoPedido = {
  diasAtras: number
  minuto: number
  cliente: number
  /** `produto` é o índice em `DEMO_PRODUTOS`. */
  linhas: { produto: number; qtd: number }[]
  fim: 'entregue' | 'pronto' | 'pago' | 'cancelado_pago' | 'cancelado'
}

const P = DEMO_CLIENTE_PRINCIPAL
export const DEMO_PEDIDOS: DemoPedido[] = [
  { diasAtras: 27, minuto: 620, cliente: 0, linhas: [{ produto: 0, qtd: 1 }, { produto: 2, qtd: 2 }], fim: 'entregue' },
  { diasAtras: 25, minuto: 700, cliente: 6, linhas: [{ produto: 7, qtd: 1 }], fim: 'entregue' },
  { diasAtras: 24, minuto: 905, cliente: 1, linhas: [{ produto: 3, qtd: 2 }, { produto: 4, qtd: 1 }], fim: 'entregue' },
  { diasAtras: 20, minuto: 780, cliente: 3, linhas: [{ produto: 7, qtd: 1 }, { produto: 8, qtd: 1 }], fim: 'entregue' },
  { diasAtras: 19, minuto: 990, cliente: 1, linhas: [{ produto: 10, qtd: 1 }, { produto: 11, qtd: 1 }], fim: 'cancelado_pago' },
  { diasAtras: 15, minuto: 840, cliente: 6, linhas: [{ produto: 12, qtd: 1 }], fim: 'cancelado' },
  { diasAtras: 12, minuto: 930, cliente: 0, linhas: [{ produto: 9, qtd: 1 }], fim: 'entregue' },
  { diasAtras: 10, minuto: 660, cliente: 4, linhas: [{ produto: 1, qtd: 2 }, { produto: 2, qtd: 1 }], fim: 'entregue' },
  { diasAtras: 9, minuto: 615, cliente: P, linhas: [{ produto: 8, qtd: 1 }, { produto: 3, qtd: 1 }], fim: 'entregue' },
  { diasAtras: 7, minuto: 870, cliente: 11, linhas: [{ produto: 13, qtd: 1 }], fim: 'entregue' },
  { diasAtras: 4, minuto: 960, cliente: 8, linhas: [{ produto: 11, qtd: 2 }, { produto: 12, qtd: 1 }], fim: 'pronto' },
  { diasAtras: 2, minuto: 690, cliente: P, linhas: [{ produto: 0, qtd: 1 }, { produto: 2, qtd: 1 }], fim: 'pronto' },
  { diasAtras: 1, minuto: 645, cliente: 3, linhas: [{ produto: 10, qtd: 1 }], fim: 'pago' },
  { diasAtras: 1, minuto: 1010, cliente: 3, linhas: [{ produto: 4, qtd: 3 }], fim: 'cancelado' },
]

/** Resgates de prêmios dos outros clientes, em ordem cronológica: índice do prêmio em `DEMO_PREMIOS`, dias atrás e situação final. */
export const DEMO_RESGATES: { premio: number; diasAtras: number; fim: 'entregue' | 'pendente' | 'cancelado' }[] = [
  { premio: 1, diasAtras: 20, fim: 'entregue' },
  { premio: 3, diasAtras: 16, fim: 'entregue' },
  { premio: 0, diasAtras: 13, fim: 'entregue' },
  { premio: 2, diasAtras: 9, fim: 'entregue' },
  { premio: 0, diasAtras: 6, fim: 'cancelado' },
  { premio: 3, diasAtras: 2, fim: 'pendente' },
  { premio: 1, diasAtras: 1, fim: 'entregue' },
]

/** O que o cliente principal ganhou à parte (pontos de boas-vindas e indicação) e o prêmio que ele já retirou. */
export const PRINCIPAL_PONTOS = [
  { diasAtras: 26, pontos: 120, motivo: 'Bônus de boas-vindas' },
  { diasAtras: 11, pontos: 60, motivo: 'Indicação de uma amiga' },
] as const
export const PRINCIPAL_RESGATE = { premio: 1, diasAtras: 10 } as const
/** Saldo mínimo do cliente principal depois de tudo (a demonstração mostra "mais de 200 pontos"). */
export const PRINCIPAL_SALDO_MINIMO = 230

// ---- Planejamento da agenda ------------------------------------------------------------------------------------

const GRADE_MIN = 15
export const DIAS_PASSADO = 28
export const DIAS_FUTURO = 14

/** Gerador pseudoaleatório determinístico (mulberry32): o mesmo `semente` gera sempre a mesma agenda. */
export function sorteador(semente: number): () => number {
  let a = semente >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export type Marcacao = {
  /** Posição estável na agenda: serve para conferir, numa nova rodada, o que já foi criado. */
  profissional: number
  data: string
  minuto: number
  fim: number
  startsAt: Date
  endsAt: Date
  servicos: number[]
  cliente: number
  /** Qual dos pets do cliente (posição em `pets`). */
  pet: number
  /** Sorteio de 0 a 1 que decide o desfecho de uma marcação já passada. */
  sorteio: number
}

export type EntradaDoPlano = {
  /** Data local (AAAA-MM-DD) da primeira rodada: a agenda começa em `ancora - 28`. */
  ancora: string
  /** Último dia planejado (data local, inclusive), normalmente hoje + 14. Estender `ate` só acrescenta dias ao fim do plano. */
  ate: string
  fuso: string
  /** Datas sem expediente (fechamentos). */
  fechados: readonly string[]
  /** Horários já bloqueados ou reservados (por profissional e data): nada é marcado neles. */
  bloqueios: readonly { profissional: number; data: string; startMin: number; endMin: number }[]
  /** Por cliente que entra no sorteio (o principal fica de fora): o porte de preço de cada pet. */
  clientes: readonly { variantes: readonly PriceVariant[] }[]
}

type Intervalo = { startMin: number; endMin: number }
const sobrepoe = (a: Intervalo, b: Intervalo) => a.startMin < b.endMin && b.startMin < a.endMin

/** O dia do encaixe da demonstração: o primeiro dia útil (segunda a sexta, aberto) depois da âncora. */
export function diaDoEncaixe(ancora: string, fechados: readonly string[]): string {
  for (let delta = 1; ; delta += 1) {
    const data = addDays(ancora, delta)
    const dia = weekdayOf(data)
    if (dia !== 'SATURDAY' && dia !== 'SUNDAY' && !fechados.includes(data)) return data
  }
}

/** A janela da Bia nesse dia (10:00 às 12:00) fica livre no plano: nela a demonstração põe o atendimento normal e o encaixe. */
export const JANELA_DO_ENCAIXE = { profissional: 0, startMin: 600, endMin: 720 } as const

/**
 * Distribui as marcações de `ancora - 28` até `ate` (a sequência é determinística e só cresce no fim), em rodízio de profissionais e de clientes (alguns
 * clientes voltam bem mais que outros), sem sobrepor horários de um profissional, de um cliente nem bloqueios. O pet é
 * sorteado entre os do cliente.
 */
export function planejarAgenda(e: EntradaDoPlano): Marcacao[] {
  const sorteio = sorteador(20261123)
  const total = e.clientes.length
  const ocupadoProf = new Map<string, Intervalo[]>()
  const ocupadoCliente = new Map<string, Intervalo[]>()
  for (const b of e.bloqueios) {
    const chave = `${b.profissional}|${b.data}`
    ocupadoProf.set(chave, [...(ocupadoProf.get(chave) ?? []), { startMin: b.startMin, endMin: b.endMin }])
  }
  const marcacoes: Marcacao[] = []
  for (let delta = -DIAS_PASSADO; ; delta += 1) {
    const data = addDays(e.ancora, delta)
    if (data > e.ate) break
    if (e.fechados.includes(data)) continue
    const dia = weekdayOf(data)
    if (!WEEKDAYS.includes(dia)) continue
    // Mais movimento no passado e bastante folga no futuro: o cliente sempre acha horário livre.
    const chance = delta < 0 ? 0.5 : Math.max(0.15, 0.36 - delta * 0.012)
    for (const [p, prof] of DEMO_PROFISSIONAIS.entries()) {
      const faixas = prof.expediente[dia] ?? []
      const ja = ocupadoProf.get(`${p}|${data}`) ?? []
      for (const faixa of faixas) {
        let cursor = Math.ceil(faixa.startMin / GRADE_MIN) * GRADE_MIN
        while (cursor < faixa.endMin) {
          if (sorteio() > chance) {
            cursor += GRADE_MIN * (1 + Math.floor(sorteio() * 3))
            continue
          }
          // Cliente com preferência: o expoente concentra as visitas nos primeiros da lista.
          const cliente = Math.floor(sorteio() ** 1.5 * total)
          const perfil = e.clientes[cliente]
          const pet = Math.floor(sorteio() * (perfil?.variantes.length ?? 1))
          const variante = perfil?.variantes[pet] ?? 'DOG_MEDIUM'
          const sugerida = prof.combinacoes[Math.floor(sorteio() * prof.combinacoes.length)] ?? [0]
          let combinacao = sugerida.filter((n) => prof.servicos.includes(n))
          if (combinacao.length === 0) {
            combinacao = prof.servicos.slice(0, 1)
          }
          const minutos = combinacao.reduce((soma, n) => {
            const s = DEMO_SERVICOS[n]
            return soma + (s ? precoDoServico(s, variante).durationMin : 0)
          }, 0)
          if (combinacao.length === 0 || minutos === 0) {
            cursor += GRADE_MIN
            continue
          }
          const intervalo = { startMin: cursor, endMin: cursor + minutos }
          const chaveCliente = `${cliente}|${data}`
          const conflito =
            intervalo.endMin > faixa.endMin ||
            ja.some((o) => sobrepoe(o, intervalo)) ||
            (ocupadoCliente.get(chaveCliente) ?? []).some((o) => sobrepoe(o, intervalo))
          if (conflito) {
            cursor += GRADE_MIN
            continue
          }
          ja.push(intervalo)
          ocupadoCliente.set(chaveCliente, [...(ocupadoCliente.get(chaveCliente) ?? []), intervalo])
          marcacoes.push({
            profissional: p,
            data,
            minuto: intervalo.startMin,
            fim: intervalo.endMin,
            startsAt: minuteToInstant(data, intervalo.startMin, e.fuso),
            endsAt: minuteToInstant(data, intervalo.endMin, e.fuso),
            servicos: combinacao,
            cliente,
            pet,
            sorteio: sorteio(),
          })
          cursor = intervalo.endMin + GRADE_MIN * Math.floor(sorteio() * 3)
        }
      }
      ocupadoProf.set(`${p}|${data}`, ja)
    }
  }
  return marcacoes.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime() || a.profissional - b.profissional)
}

export type Desfecho = 'concluir' | 'faltar' | 'cancelar' | 'confirmar'

/** O que acontece com a marcação, dado o "agora": as que já terminaram viram concluídas, faltas ou cancelamentos. */
export function desfechoDe(m: Pick<Marcacao, 'sorteio' | 'endsAt'>, agora: Date): Desfecho {
  if (m.endsAt.getTime() <= agora.getTime()) return m.sorteio < 0.8 ? 'concluir' : m.sorteio < 0.9 ? 'cancelar' : 'faltar'
  return m.sorteio < 0.07 ? 'cancelar' : 'confirmar'
}
