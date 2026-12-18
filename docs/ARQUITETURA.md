# Arquitetura

Um projeto Next.js 16 (TypeScript estrito, Prisma 7, PostgreSQL) que serve dois endereços. O produto está em
`docs/PRODUTO.md`; as regras de tempo, em `docs/TEMPO.md`.

## Hosts

`DEV_HOST` e `APP_HOST` vêm do ambiente (nunca fixos no código); `LEGACY_PAINEL_HOST` é opcional. `hostConfigFromEnv` e
`DEFAULT_HOSTS` (`src/server/hosts.ts`) são a única leitura deles: `env.ts`, o proxy e `scripts/dev.ts` a usam.

| Host | Quem usa | Pasta em `src/app/` |
|---|---|---|
| `DEV_HOST` (painel dev) | admins da plataforma | `dev/` |
| `APP_HOST` (Agenda Flui) | donos, equipes e clientes | `app/` |
| `LEGACY_PAINEL_HOST` (opcional) | só redireciona | nenhuma |

Rotas do `APP_HOST`:

| Caminho | O que é |
|---|---|
| `/` | decide o destino da pessoa (`auth/destination.ts`) |
| `/entrar`, `/esqueci-a-senha`, `/redefinir-senha/<token>`, `/convite/<token>` | entrada da pessoa, convite e senha por link |
| `/painel/**` | painel da loja (equipe); `/painel/comecar` é o começo do dono (`domain/onboarding/`) |
| `/<slug>/**` (`entrar`, `cadastro`, `boas-vindas`, `agendar`, `horarios`, `pets`, `premios`, `loja`, `mais`, `servicos`) | área do cliente da loja: página pública, quiz do pet, Início, Serviços (agendar em passos; `agendar` só redireciona), Prêmios, Loja e a conta na loja |
| `/conta` | Minha conta (senha, Google, e-mail) |
| `/google/entrar`, `/google/retorno` | Entrar com Google (`/google/falso` só com `INTEGRATIONS_MODE=fake`) |
| `/suporte/<token>` | passagem do "entrar como" do admin |
| `/webhooks/mercadopago/<chave>` | webhook do Mercado Pago |
| `/webhooks/asaas` | webhook do Asaas (cabeçalho `asaas-access-token`) |
| `/arquivos/**`, `/brand/**`, `/healthz` | arquivos enviados, marca e saúde |

Os nomes de rota do sistema são reservados e nenhuma loja os usa como identificador (`src/shared/reserved-slugs.ts`).

`src/proxy.ts` lê o cabeçalho `Host` (nunca `X-Forwarded-Host`) e chama `routeRequest`: reescreve `/x` para `/<área>/x`
(`dev/` ou `app/`), deixa passar `/_next`, `/brand`, `/arquivos` e `/healthz` (este em qualquer host) e responde 404 a host
desconhecido ou a caminho que já comece com o nome de uma pasta-raiz (`dev` ou `app`: elas não são acessíveis direto). No
`LEGACY_PAINEL_HOST`, `legacyPainelPath` responde 308 para o `APP_HOST` (`/definir-senha/<t>` vira `/convite/<t>`, o resto
vira `/painel/...`; `/entrar`, `/esqueci-a-senha`, `/redefinir-senha`, `/arquivos` e `/brand` mantêm o caminho; `/_next` é 404). O
proxy do servidor precisa preservar o `Host`; as rotas POST do painel dev conferem `Origin == Host`.

## Camadas

- `src/app/` rotas e telas (Server Components e Server Actions). Fina: autentica, valida a entrada e chama o domínio.
  `_lib/` guarda o apoio das telas; `healthz/` e `arquivos/` (imagens enviadas) atendem em todos os hosts.
- `src/server/domain/` toda a regra de negócio, por assunto: `scheduling`, `catalog`, `customers`, `team`, `settings`,
  `reports`, `notifications` (fila), `calendar` (fila do Google Agenda), `onboarding`, `pets`, `storefront`, `loyalty`, `banners`,
  `store` e `platform` (painel dev). Minha conta mora em `auth/person-account.ts`.
  Cada função recebe `ctx` (conta, ator, `ctx.db`, `ctx.clock()`); nunca usa o cliente Prisma cru nem `new Date()`.
  Erros são `DomainError` (`domain/errors.ts`), que também exporta o `z` usado nos esquemas.
- `src/server/auth/` a pessoa e a sessão, senhas, papéis e capacidades (`capabilities.ts`), Google (`google/`), Minha conta, limites de taxa, suporte.
- `src/server/db/` cliente Prisma (um só por processo, guardado no `globalThis` em qualquer ambiente: o build de produção carrega
  o módulo em várias cópias, e um pool por cópia passaria do limite de conexões do banco), `tenantDb` (`tenant.ts`), classificação dos modelos (`models.ts`), retenção, saúde.
- `src/server/{time,integrations,notifications,storage}/` tempo, provedores externos (Mercado Pago, Frenet, ViaCEP e Google), fila de e-mails e arquivos.
- `src/ui/` design system (componentes, molduras, temas, estilos); `src/shared/` código sem servidor (módulos, tema).
  A marca vem do repositório `branding/` (pasta irmã `../branding`); os tokens ficam em `src/ui/styles/tokens.css`; o tema por conta (cores da loja) em `src/shared/theme` e `src/ui/theme`.

## Interface

- A moldura (topo, menu, barra do celular) mora no `layout.tsx` de cada área: `PainelShell` (`/painel`), `ClienteShell`
  (`/<slug>/(area)`, só para o cliente logado), `AccountShell` (`/conta`), `DevShell` (painel dev). Ao navegar, ela não remonta.
  Por isso a página pública da loja (que nunca leva a moldura) vem em `ClienteForaDaMoldura`: se o cliente perde o vínculo no
  meio do uso e o guard o manda para ela com a moldura ainda montada, ela não se desenha e pede `router.refresh()`, que refaz
  o layout já sem moldura.
- Carrossel (`Carrossel`, em `src/ui/components`): rolagem lateral com `scroll-snap`, sem biblioteca; `region` com
  `aria-roledescription="carrossel"`, itens rotulados, setas do teclado, setas na tela só no computador, pontos opcionais e
  avanço automático opcional (só com `prefers-reduced-motion: no-preference`, pausado por mouse, foco e aba oculta, parado
  de vez por toque, rolagem ou teclado).
- Cada página desenha só o miolo: `ShellPage` (painel e dev), `AccountPage` (conta) ou `ClientePagina` (área do cliente), que envolvem o
  conteúdo em `PageTransition` (`ViewTransition` do React). O `loading.tsx` de cada rota é só o esqueleto do miolo, com a
  forma da tela. Como ele vale também para as rotas de dentro, a tela que tem outras dentro (`/painel`, `/painel/clientes`, `/contas`...) mora
  com o esqueleto dela num grupo `(indice)`.
- Largura: uma por tipo de tela, sempre no meio da área disponível (ao lado da barra lateral, quando há), com o título e o conteúdo
  nas mesmas bordas. Quem decide é a moldura, pela `width` da página; o `loading.tsx` da tela repete a mesma. `ShellPage`: sem `width`,
  1200 px (listas, números, fichas largas); `full`, sem teto (a agenda); `medium`, 60 rem (Começar, configurações, ficha do profissional, nova conta);
  `column`, 44 rem (formulário de uma coisa só e detalhe de pedido). `ClientePagina`: sem `width`, 72 rem (Início, Loja, produto,
  Prêmios, Meus pets com três ou mais); `column`, 40 rem (quiz, pet, horários, pedidos, carrinho, formulários, Mais). `AccountPage` é
  sempre coluna (40 rem). Nenhuma tela põe largura máxima própria no seu bloco principal.
- Quiz do pet: no computador (a partir de 60 rem) é um cartão no meio da tela nas duas direções, com altura mínima igual em todos os
  passos; no celular ocupa a tela, com os botões presos na base.
- Ritmo do painel dev (`src/ui/styles/dev.css`, escopo `.af-shell--dev`): o miolo empilha os blocos com 1,5 rem; cartão tem 1 rem de
  respiro no celular e 1,5 rem a partir de 48 rem, com 1 rem entre título, ajuda e conteúdo. A página só põe um bloco depois do outro:
  nenhuma tela cria margem própria. Título de cartão é `af-section__title` (h3), subtítulo `af-subtitle`; campos vão em
  `af-wizard__grid` (2 colunas a partir de 48 rem; no painel e no dev a dica vem depois do campo, para as linhas alinharem); fatos rótulo e valor em
  `af-facts`; números em `af-metrics` e `af-tiles` (grade automática, número de 1,75 rem); tabela que não vira cartão no celular
  é `af-compact`; ação de perigo discreta é `af-button--perigo`.
- Envio de imagem: um componente só, `ImageUpload` (`src/ui/components`), com as formas `logo`, `square`, `wide` (16:9) e `round`
  (foto com botão de câmera). A área inteira abre o seletor e aceita arrastar e soltar; escolher mostra a prévia e envia sozinho
  (`requestSubmit`), com tipo e tamanho conferidos na hora. É um formulário POST multipart para a rota da imagem, que volta à tela
  com o código no endereço; `anchor` leva de volta ao trecho da página. Antes de o JavaScript assumir, ou sem ele, o formulário
  também envia. O quiz do pet guarda a foto até salvar e tem controle próprio.
- Listas usam `DataList`: tabela no desktop, cartões no celular. Movimento só com `transform` e `opacity`, respeitando
  `prefers-reduced-motion`.

O ESLint impõe as fronteiras: cliente Prisma cru só em `src/server/db`, `auth`, `notifications`, `domain/platform`, `prisma`, `scripts` e
`tests`; rotas não importam `tenantDb`; `new Date(texto)` e os métodos locais de data são proibidos fora de `src/server/time/`.

## Nicho e agenda da equipe

- Nicho: o que é do ramo da conta mora no registro `src/server/niches/` (puro) e em tabelas próprias (`pets`, `service_prices`).
  O domínio lê o nicho por `getNicheSettings`; funções do nicho pet chamam `requirePetNiche` (`niche_unavailable`). O nicho não é
  módulo. Elegibilidade, preço e tempo por animal e porte têm uma regra só, em `domain/catalog/pricing.ts`.
- Folhas da agenda (`src/app/app/painel/agenda/`): `AgendaPainel` guarda qual está aberta (marcar, bloquear, ficha, remarcar,
  confirmar arrasto, bloqueio, decidir) e as folhas só desenham o que `getAgendaPage` entrega (`details` só dos atendimentos do que a visão mostra, `prefillCustomer`; `canFinish` diz se já dá para concluir ou marcar falta);
  toda mudança passa pelas ações de servidor da pasta (`mudarSituacao`, `avisarLivre`, `ajustarAtendimento`, `remarcarAtendimento`,
  `marcarHorario`) e por `bloquearHorario` e `removerBloqueio` (`equipe/actions.ts`, permissão `manage_own_availability`), que revalidam a página.
  `buscarHorarios` aceita `rescheduling` (o horário do próprio atendimento fica livre).
- Agenda: o cliente segue todas as regras (grade, folga, expediente, prazos); a equipe marca em qualquer minuto e com duração de 5 a
  720 min. Conflito da equipe volta como `conflict` com `reason: 'needs_confirmation'` e uma impressão (`acknowledged`); repetir o pedido
  com a impressão grava, e o que sobrepõe um normal vira encaixe (`is_squeeze_in`, `scheduling/squeeze-in.ts`). Quando um normal sai,
  os encaixes do intervalo são reavaliados na mesma transação.

## Unidades (várias lojas físicas)

- Tabelas de conta `units` e `professional_units` (profissional sem ligação atende em todas) e `appointments.unit_id` (FK composta,
  `RESTRICT`); `businesses.is_franchise` é só informativo. O domínio mora em `domain/units/` (`units.ts`, `professional-units.ts`,
  `choices.ts`); na interface a loja física é "Unidade" ("Loja" é o módulo de produtos).
- Uma regra só decide "várias unidades": `multiUnit` (2 ou mais unidades ativas e não arquivadas; cacheada por requisição). Com 0 ou 1,
  `resolveBookingUnit` devolve `null` e ignora o `unitId` enviado: nenhum passo, filtro ou coluna novo, e o agendamento fica sem unidade.
  Com 2 ou mais, a unidade é obrigatória em `getAvailability`, nas buscas de dias e em `bookAppointment` (cliente e equipe).
- `listCandidates(ctx, serviceIds, db, unitId)` filtra quem atende na unidade; remarcar usa a unidade do agendamento e recusa o
  profissional que não atende nela; `adjustAppointment` troca a unidade (só a equipe). Expediente e sobreposição seguem por profissional.
- Arquivar unidade não apaga atendimentos: os futuros continuam válidos. `getAgenda` com `unitId` limita as colunas a quem atende na
  unidade e os atendimentos aos dela (os sem unidade, anteriores às unidades, aparecem em qualquer filtro).
- Telas de unidades (Configurações, começo da conta e painel dev) dividem `app/_lib/UnidadesEditor` e `UnidadeCampos`; o painel dev chama o mesmo domínio por `domain/platform/units.ts` (contexto de admin, que tem `manage_settings`). O passo `UNITS` do começo conta como feito quando já existe unidade.
- Cliente: `getUnitChoices` alimenta a consulta `unidadesPara` e o passo `unidade` da máquina do Agendar (`agendar/fluxo.ts`, `servicos/passos.ts`): `multi` e `unitId` entram no estado, trocar pet ou serviços limpa a unidade, `unidadeUnica` pula o passo quando só uma serve, e a consulta de profissionais espera a unidade. Horários e marcação levam `unitId`; o Remarcar usa a unidade do atendimento. `getStorefront.units` (vazio com menos de 2) alimenta "Nossas unidades"; `getRebookSuggestion` leva `unidade=` na consulta do "De novo".
- Equipe: `getAgendaPage` aceita `unidade` e devolve `units`, `unitId` e `unitIds` de cada profissional (a folha Marcar filtra por ele); o link de mapa é `shared/maps-link.ts`.
- Avisos e Google Agenda: `notifications/load.ts` e `calendar/worker.ts` leem a unidade do atendimento (`unitAddressLabel`); o e-mail ganha a linha "Unidade" e o evento, `location` (a unidade vence o endereço da loja na cópia do cliente).
- Loja demo (`scripts/demo-create.ts`): a seção `unidades` cria Batel e Água Verde, liga os profissionais (`DEMO_PROFISSIONAIS[].unidades`) e dá às marcações antigas a primeira unidade de quem atendeu; as marcações novas do roteiro levam a primeira unidade do profissional.

## Isolamento entre contas

Cada negócio é uma conta (`businesses`). Os modelos são classificados em `src/server/db/models.ts` (de conta,
de conta opcional, de plataforma ou o próprio registro da conta).

- `tenantDb(businessId)` (`src/server/db/tenant.ts`) é o único caminho para dados de conta: filtra por `businessId` em toda
  leitura, alteração e exclusão, grava a conta no `create`, recusa escrita aninhada, SQL cru e modelos de plataforma
  (inclusive por relação, em `include`, `where` e `orderBy`).
- No banco, toda tabela de conta tem `business_id` e as relações entre elas usam FK composta com `business_id`: uma linha
  nunca aponta para outra conta. `tests/integration/schema.test.ts` confere a estrutura e falha para tabela nova sem
  classificação ou sem FK composta.
- Tabela nova: classifique em `models.ts`; migrações com índices parciais e FKs compostas são geradas pelo diff de
  schema para schema (o schema Prisma não os expressa).

## Acesso e papéis

- **Painel dev**: administradores da plataforma (`platform-auth.ts`, cookie `af_dev_session`, sessão de 12 h). Criam contas, ligam módulos,
  configuram integrações e as chaves do Google e veem métricas, auditoria e o estado do sistema (`/auditoria/sistema`).
- **A pessoa** (`users`): uma conta por pessoa, com senha e/ou Google, que serve à equipe e aos clientes. Uma sessão única de 30 dias
  (cookie `af_session`, `httpOnly`, `SameSite=Lax`, `Secure` em produção; `auth/session.ts`) vale para o painel e para as lojas em que
  ela é cliente (`customers.user_id`). Depois de toda entrada, `auth/destination.ts` decide para onde ela vai: equipe ativa vai ao
  painel; senão, a loja em que é cliente (a última usada na sessão ou a ligação mais recente); sem nenhuma, a tela "sem loja". O
  banco recusa um segundo vínculo ativo de equipe do mesmo usuário, e o contexto da loja da equipe vem desse único vínculo, relido a
  cada chamada. Painel e área do cliente sempre reconferem o vínculo (nada confia na URL sozinha): toda página, ação e consulta de
  `/<slug>/**` resolve a visita (`resolveStoreVisit`, via `requireCustomer`/`clienteAction`) e usa um contexto de ator `customer`; o
  carrinho da Loja fica num cookie `httpOnly` por loja (`af_carrinho`) que guarda o dono (resumo do id do cliente: o carrinho de
  outra pessoa no mesmo aparelho vale como vazio), e a área do cliente não cria nenhuma trava nova.
- **Papéis da equipe**: `OWNER`, `MANAGER` e `PROFESSIONAL` mapeiam para capacidades (`can()` em `capabilities.ts`); o domínio chama
  `authorize`. A conta sempre mantém ao menos um dono ativo. Convite e redefinição de senha são por link, para todos.
- **Código de e-mail** (`email_codes`, `auth/email-code.ts`): 6 dígitos, para o cadastro pela loja (`SIGNUP`) e a troca de e-mail
  (`EMAIL_CHANGE`).
- **Google** (OIDC, código + PKCE): `auth/google/` guarda `state`, `nonce` e o verificador no cookie assinado `af_google`, confere o
  `id_token` pelo JWKS e aplica as regras de vínculo na função pura `decideGoogle`, sob trava. As chaves (ID e segredo do cliente)
  são gravadas só pelo admin (`domain/platform/google-settings.ts`, cifradas) e lidas em texto só pelo leitor restrito
  `domain/platform/google-secrets.ts`, que só `src/server/auth/google/**` importa (o embrulho `auth/google/config.ts` também é importado por `src/server/calendar/**`; ESLint e `tests/unit/google-secrets-imports.test.ts`).
- **Suporte** ("entrar como", `support-session.ts`): o admin troca um token de passagem (60 s, uso único) por uma sessão de
  60 minutos fixos no painel do negócio, com poderes de dono, menos redefinir senha de alguém, Minha conta e ver segredos. Admin ou conta inativos derrubam a
  sessão na requisição seguinte. As ações ficam na auditoria.
- Limites de taxa por IP e por e-mail ficam no banco (`rate-limit-db.ts`).

## Módulos

Três módulos opcionais por conta (`src/shared/modules.ts`): `loyalty` (fidelidade), `banners` e `store` (loja). O admin os liga na aba Módulos do painel dev (`business_modules`). Cada função de domínio do módulo chama
`requireModule` (`domain/modules.ts`), que lança `module_disabled`; a rota vira 404 e a interface esconde o menu. Desligar
guarda os dados. A capacidade `manage_*` correspondente controla quem edita.

## Integrações e segredos

Mercado Pago (pagamento), Frenet (frete) e ViaCEP (CEP) ficam em `src/server/integrations/`, escolhidos por
`INTEGRATIONS_MODE` (`real` ou `fake`; produção só `real`). Os tokens por conta ficam cifrados (`auth/secret-box.ts`: AES-256-GCM,
chave derivada do `APP_SECRET`, conta e campo autenticados junto). Só o admin os grava. A leitura em texto puro passa pelo
leitor restrito `domain/platform/integration-secrets.ts`, que só `domain/store/**` pode importar (o arquivo mora em `domain/platform`, e o resto de `domain/platform` não o importa)
(ESLint e `tests/unit/integration-secrets-imports.test.ts`). O texto puro nunca vai para tela, API, log ou auditoria; as telas
mostram só os 4 últimos caracteres. O webhook do Mercado Pago é `POST /webhooks/mercadopago/{chave da conta}`: a chave
secreta da URL identifica a conta e o estado do pagamento vem sempre da consulta à API do provedor.

## Cobrança das mensalidades (Asaas)

A plataforma cobra a mensalidade de cada loja pelo Asaas. Todo o domínio mora em `src/server/domain/platform/billing/`, recebe `now`
por argumento e só o admin o aciona. O cliente HTTP está em `src/server/integrations/asaas.ts` (`INTEGRATIONS_MODE=fake` usa o
`FakeAsaas`; nenhum teste chama a rede): `User-Agent: AgendaFlui/0.1.0`, timeout de 15 s, POST nunca repetido, GET, PUT e DELETE
repetidos até 4 vezes em 5xx ou falha de rede. Mensagem de erro nunca traz texto do provedor.

**Tabelas de plataforma** (sem `business_id` obrigatório; `tenantDb` as recusa, ver `db/models.ts`):

| Tabela | Guarda |
|---|---|
| `billing_settings` | uma linha: ambiente, chave selada, hash do `authToken` do webhook, id da conta no Asaas (`walletId`), situação do webhook, padrões (multa, juros, janela de "a pagar", se o Asaas avisa o cliente) |
| `billing_plans` | os planos: nome (único sem diferenciar maiúsculas), descrição, valor, ciclo (`MONTHLY`/`YEARLY`), forma, fidelidade (0 a 36), ativo, ordem, `version`; `businesses.billing_plan_id` é o plano da conta (solta se o plano sumir) |
| `billing_customers` | o customer do Asaas de cada loja, o documento e o token público de `/pagar` |
| `billing_subscriptions` | a assinatura da loja: `CREATING`, `ACTIVE`, `CANCELED` ou `CANCEL_FAILED`; primeiro vencimento (o dia fixo de 1 a 28 vem dele), valor, forma, ciclo, multa, juros, `version`, e a cópia do plano da ativação (`plan_id`, `plan_name`, `commitment_months`); `plan_id` é nulo na cobrança antiga, feita sem plano, e tudo funciona assim |
| `billing_payments` | um mês por linha: estado local (`stateFetchedAt` impede regredir), forma, vencimento, `paidAt`, PIX guardado e `pixExpiresAt` |
| `billing_events` | caixa de entrada do webhook; índice parcial dos não processados |

**Planos** (`billing/plans.ts`, `billing/methods.ts`). Só o admin mexe. Criar, editar e desativar conferem `version`; apagar só sem conta anexada
e sem cobrança ligada (`plan_in_use`). `activateSubscription` recebe o `planId` (plano ativo), o valor combinado opcional, o primeiro vencimento e o
documento; o plano dá ciclo, forma e fidelidade, que ficam copiados na cobrança, e vira o plano da conta. A forma vira o tipo do Asaas em
`asaasBillingType` (cartão ou Pix é `UNDEFINED`); o ciclo vai ao Asaas na criação da assinatura. A fidelidade (`commitment_months` a partir do primeiro vencimento) só serve para avisar no cancelamento.

**Teste grátis** (`billing/trial.ts`; as contas de data em `billing/trial-dates.ts`, usadas também pelas telas). `businesses.trial_ends_on` é o dia
em que a cobrança começa, no calendário de São Paulo (nulo: sem teste). `changeTrial` dá, estende, muda, encerra e retira: relê o admin, trava `billing`,
confere a versão da conta, recusa com cobrança aberta e audita (`billing.trial_*`). `activateSubscription` recusa vencimento antes do fim do teste e
confere de novo sob a trava, na reserva. `currentTrial` diz se o teste ainda interessa: valendo, ou acabado sem cobrança aberta nem cancelada depois do fim dele.

**Chave e segredos.** A chave de API é gravada só pelo admin (`billing/settings.ts`), cifrada com AAD `platform:asaas:api_key`; a
tela vê só os 4 últimos caracteres. Texto puro só pelo leitor restrito `domain/platform/asaas-secrets.ts`, que só
`src/server/domain/platform/billing/**` importa, e também por `billing/creds.ts` (`credsOrThrow`), com a mesma regra (ESLint e `tests/unit/asaas-secrets-imports.test.ts`). O `authToken` do webhook é
gerado por nós; fica só o hash, conferido em tempo constante por `checkWebhookToken`. A conta é identificada pelo `walletId`, não
pelo nome. Com assinatura aberta (`CREATING`, `ACTIVE` ou `CANCEL_FAILED`) não se desconecta (a reserva de uma ativação e o "Desconectar" travam a linha das configurações, então não passam juntos); trocar a chave com o webhook em erro ou interrompido confere o webhook de novo (reativa ou registra outro) e limpa o aviso; com customers ou assinaturas gravados
o ambiente e a conta não mudam (`billing_env_locked`). "Limpar dados de teste" só existe no sandbox e conectado; para ir à produção, limpa-se antes de desconectar.

**Webhook** (`POST /webhooks/asaas`). Confere o cabeçalho `asaas-access-token`, recusa corpo acima de 1 MB (413), grava o evento em
`billing_events` (idempotente por `eventId`) e responde 200 sem corpo; o processamento roda em `after()`. Acima do teto por IP
(`webhookAsaasIp`; sem IP não há limite) o evento também é gravado e a resposta é 200 (nunca 429 com token válido), mas só o
agendador o processa. O processador único (`billing/events.ts` e `sync.ts`) lê o estado do pagamento na API do Asaas (o relógio `t0`
vem logo antes de cada consulta), trava `billing` da loja e descarta a leitura mais antiga que `stateFetchedAt`. Evento de uma
assinatura ainda `CREATING` fica pendente e entra quando a ativação termina. `SUBSCRIPTION_DELETED`/`INACTIVATED` só leva `ACTIVE` a `CANCELED`: `CANCEL_FAILED` (nosso cancelamento com mês por apagar) segue para a conciliação, e a gravação do cancelamento aceita a linha que o aviso já pôs em `CANCELED`. Compensação de ativação, reserva de loja arquivada e nova tentativa de cancelamento apagam também os meses em aberto que o Asaas lista para a assinatura. A verificação de saúde do webhook grava só se a configuração ainda é a que ela leu. Falha de rede deixa o evento pendente (até 8
tentativas). Eventos processados saem após 90 dias (`retention`); os não processados nunca saem.

**Página pública** `/pagar/<token>` (`billing/public-page.ts`; rota em `src/app/app/pagar/[token]/`). É o único ponto que fala com o
Asaas a pedido de quem não tem sessão. O mês leva o nome do vencimento original e é pagável dentro da janela "a pagar". A forma vem da cobrança: Pix, boleto e cartão (a fatura do Asaas, `invoiceUrl`); o ciclo anual troca "Mensalidade" por "Anuidade". Token que não casa `[0-9a-f]{32}` responde `indisponivel` sem consultar o banco; token
desconhecido, loja arquivada e loja sem assinatura `ACTIVE` dão a mesma resposta. Busca PIX e linha digitável só dos que faltam (o
PIX guardado vale até `pixExpiresAt`) e nunca expõe e-mail, telefone, documento nem texto do provedor. O QR sai do pacote `qrcode`
como imagem de dados. Limites: `paymentPage` por token e por IP e `paymentCheck` (uma conferência "Já paguei" por token a cada
20 s). Cabeçalhos: `noindex` e `referrer` pelo `metadata`, e `Cache-Control: no-store` e `Referrer-Policy: no-referrer` pela regra
`/pagar/:token*` do `next.config.ts`, que vence a regra geral.

Trava: `billing` (por loja), sempre sozinha (ver "Travas"). Tarefas do agendador: `billing` e `billing_daily` (ver "Fila de e-mails e
agendador interno").

## Travas

Concorrência no mesmo registro é serializada por travas de transação do Postgres, sempre pela **função única**
`$lockKey(escopo, id)` do `tenantDb` (`pg_advisory_xact_lock` sobre `conta:escopo:id`; só dentro de `$transaction`). O domínio de
plataforma, que usa o cliente cru, tem `lockKeyRaw` (`db/tenant.ts`) com a mesma chave. Escopos permitidos: `professional`,
`customer`, `membership`, `business_owners`, `catalog`, `loyalty`, `banners`, `store`, `order`, `billing`. As exceções são a trava global dos
admins da plataforma (`travarAdmins` em `domain/platform/admins.ts`, `pg_advisory_xact_lock` sobre `platform_admins`) e o portão
diário da cobrança (`pg_try_advisory_xact_lock` sobre `platform:billing_daily`, em `domain/platform/billing/scheduler.ts`), que não
pertencem a nenhuma conta e por isso não cabe em `conta:escopo:id`. Para nunca esperar em círculo (deadlock 40P01), a ordem é:

- Acesso (convite, papel, desativação, redefinição de senha, entrada): `business_owners` da conta, depois os vínculos em
  ordem crescente de id, depois a linha do usuário, depois tokens e sessões (`lockUserAccess` em `auth/password-reset.ts`).
- Pessoa e loja (cadastro, entrada pela loja, adoção, Google): `lockUserAccess` da pessoa primeiro, depois `customer` da loja.
- Agenda (`lockedTransaction`, `scheduling/placement.ts`): o cliente primeiro, depois os profissionais em ordem crescente de id.
  A reavaliação de encaixes (`scheduling/squeeze-in.ts`) roda sob as mesmas travas de profissional (nenhuma trava nova). A
  restrição `appointments_no_overlap` vale só entre agendamentos normais; o encaixe (`is_squeeze_in`) fica de fora.
- Remover profissional (`removerProfissional`, `access-core.ts`): acesso primeiro (`business_owners`, vínculos), depois `professional`.
- Escopos sozinhos, sem combinar com outros: `catalog`, `loyalty`, `banners`, `customer` (resgate, ajuste, endereço) e `membership`. `store` também trava sozinho em produtos e categorias. `billing` (cobrança de uma loja) trava sozinho e só pelo domínio de plataforma (`lockKeyRaw(tx, businessId, 'billing', businessId)`): ativar, cancelar, aplicar pagamento do Asaas, ação sobre um mês, mudar o status da loja, arquivar e apagar a conta de vez (`deleteBusiness` em `domain/platform/businesses.ts`: sob `billing`, confere a conta arquivada, a mensalidade e os pagamentos do Mercado Pago, grava a auditoria e dá um `DELETE` só, que leva o resto em cascata). A limpeza das pessoas que ficaram sem vínculo vem depois do commit, fora de `billing`: uma transação por pessoa, com `lockUserAccess` (`deletePersonIfUnlinked` em `auth/store-leave.ts`, a mesma regra de "excluir minha conta na loja").
- Loja: criar pedido trava `store` e reserva o estoque; cancelar, vencer e estornar travam `order` e devolvem. As linhas de
  produto são sempre travadas em ordem de id. Nunca `store` e `order` juntos.

## Fila de e-mails e agendador interno

Os avisos (só por e-mail) entram em `notifications` na mesma transação do fato que os gerou
(`domain/notifications/outbox.ts`). Dono e gerente podem ligar, em Minha conta, os avisos de toda a loja: linhas marcadas
`audience: 'watcher'`, que o envio confere de novo contra o papel e a preferência. O envio (`src/server/notifications/`) reserva
linhas com `FOR UPDATE SKIP LOCKED` por 2 minutos (`claim.ts`), decide, renderiza e entrega (`channels/`: SMTP e Resend; arquivos em
`.local/mail` em desenvolvimento), com até 5 tentativas e espera crescente. A garantia é "pelo menos uma vez".

`scheduler.ts` sobe com o servidor (`src/instrumentation.ts`; desliga com `WORKER_ENABLED=false`) e roda em qualquer número de
instâncias. Cada execução é gravada em `scheduler_runs` e aparece em `/auditoria/sistema`. Tarefas: `notifications` (a cada minuto),
`store` (varredura de pedidos vencidos e conferência no Mercado Pago), `calendar` (envio ao Google Agenda, a cada minuto),
`billing` (cobrança: a cada 5 min reprocessa eventos pendentes do Asaas e a cada 30 min confere a saúde do webhook, reativando o interrompido; teto de 45 s por rodada, com flag própria que não segura os avisos), `billing_daily` (conciliação diária a partir de 04:30 de São Paulo: eventos pendentes, reservas `CREATING` com mais de 15 min resolvidas pelo `externalReference`, até 300 meses em aberto comparados com o Asaas, meses e valor das assinaturas, ajuste de dia útil e cancelamentos `CANCEL_FAILED`; a linha do dia é gravada pelo portão e só bloqueia nova execução quando terminou com sucesso ou está em andamento há menos de 2 h, então falha ou interrupção é refeita no mesmo dia; reserva de loja arquivada achada no Asaas é apagada lá, não ativada; nada é cobrado nem criado no Asaas), `cleanup` (sessões, códigos e limites vencidos, a cada hora) e `retention` (diária: avisos terminados com mais de 90 dias e
auditoria com mais de 2 anos e eventos de cobrança já processados com mais de 90 dias; `src/server/db/retention.ts`, em lotes). `npm run worker:once` roda uma rodada de avisos e termina.

### Google Agenda (só enviar)

Cada agendamento tem uma linha em `calendar_syncs` com `generation` (sobe a cada mudança, na mesma transação do agendamento, em
`afterChange` e nos pontos de `domain/calendar/queue.ts`; nunca chama o Google nem lê ligação) e `synced_generation`. A tarefa
`calendar` do agendador (`src/server/calendar/worker.ts`) reserva as linhas atrasadas (`claim.ts`, `FOR UPDATE SKIP LOCKED`), lê o
estado atual e deixa o Google igual a ele: evento com id determinístico `af<uuid sem hífens>` (PUT e, se não existe, POST); cancelado
e falta apagam. Cada linha tem dois lugares: o evento da equipe (`placed_user_id`, id `af…`) e a cópia do cliente
(`customer_placed_user_id`, id `ac…`, na agenda do cliente com conta, ficha ativa e agenda ligada); os dois são reconciliados na
mesma rodada, um independente do outro (o Google de uma pessoa falhando não impede o da outra; onde cada um ficou é gravado), e a
linha só fecha quando ambos terminam; enquanto um falta, a linha espera ou conta tentativa pela falha dele. Os eventos vão para uma agenda secundária "Agenda Flui" no Google da pessoa (escopo `calendar.app.created`): o agendador a cria
na primeira gravação e guarda o id em `users.google_calendar_id` (sobrevive a desligar e religar; criar é protegido contra
duas rodadas). Agenda apagada no Google (`IntegrationError('calendar_gone')`): o id é limpo, outra é criada, o evento é gravado
de novo e os futuros da pessoa voltam à fila; apagar evento de quem não tem agenda é nada a fazer. Ligar a agenda enfileira os
futuros dos profissionais da pessoa e os horários em que ela é o cliente (`enqueueCalendarForUserRaw`), e grava
`users.calendar_auto_off = false`; desligar a pedido da pessoa grava `true`. O login com Google (entrar, cadastro pela loja,
convite) pede o escopo da agenda com acesso offline e, no retorno, liga a agenda em melhor esforço (só se o escopo e o token
vieram, a pessoa não tem `calendar_auto_off` nem ligação ativa); qualquer erro é engolido e o login nunca falha por isso. Repetir é inofensivo; mudança durante o envio só sobe a geração e a linha volta na rodada seguinte. Falha do Google
espera 1, 5, 15, 60 e 240 min e na 6ª para (`failed_at`; uma mudança nova a revive); 429 espera 1 min sem contar; token recusado vira
`REVOKED` em `calendar_connections`. O token de renovação fica selado por pessoa (`calendar/token.ts`, leitor restrito: só
`src/server/calendar/**` o importa; ESLint e `tests/unit/calendar-token-imports.test.ts` conferem). Nenhuma trava nova: o
enfileiramento roda sob as travas da operação que o chama.

## Arquivos

Imagens enviadas (logo, fotos da equipe, banners, produtos) passam por `storage/images.ts` (valida e recodifica) e
vão para a interface `Storage` (`storage/storage.ts`), hoje em disco (`local-disk.ts`) em `STORAGE_DIR`; produção usa um
volume persistente. São servidas por `GET /arquivos/{chave}` em qualquer host, com cabeçalhos de segurança. A chave começa pelo id
da conta (`<businessId>/…`; as da plataforma, por `platform/`). A foto da pessoa (`users.avatar_upload_id`,
`auth/person-photo.ts`, rota `POST /conta/foto`) é da plataforma, porque a pessoa não é de uma loja só: só a da própria sessão,
até 20 envios por hora, trocada sob `lockUserAccess` e apagada com a pessoa. Aparece para ela (topo da loja, Mais, Minha conta) e,
na ficha do cliente no painel, quando o cadastro não tem foto (`customerPersonAvatarUrl`); nunca para outros clientes. Apagar a conta de vez remove, depois do commit, cada arquivo
registrado e a pasta inteira da conta (`deleteFolder`): o `DELETE` no banco não mexe no disco.

## Saúde e partida

`GET /healthz` consulta o banco (503 se não responder em 2 s). `scripts/start-production.ts` valida o ambiente, espera o banco,
confere fuso e travas, aplica as migrações e inicia o Next; detalhes em `docs/PUBLICACAO.md`.
