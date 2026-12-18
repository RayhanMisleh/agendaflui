# Produto

O Agenda Flui é um sistema de agendamento web para negócios de serviço. Cada negócio é uma conta (loja) com marca,
equipe, clientes e módulos próprios. Hoje o único nicho é **pet shop**; o código tem a estrutura para outros
(`src/server/niches/`). Não há app nativo nem push: tudo é web e os avisos vão por e-mail.

## Públicos

| Quem | Onde | O que faz |
|---|---|---|
| Admin da plataforma | painel dev (`DEV_HOST`) | cria contas, liga módulos, cadastra integrações e chaves do Google, acompanha o sistema |
| Dono, gerente, profissional | painel do negócio (`APP_HOST/painel`) | agenda, clientes, equipe, serviços, módulos, relatórios, configurações |
| Cliente | área do cliente (`APP_HOST/<slug>`) | agenda, remarca, cancela, cuida dos pets, prêmios e loja |

Termos fixos em todas as contas (`src/shared/terms.ts`): "Profissional/Profissionais", "Cliente/Clientes", "Pontos", "Clube".

## Endereços

- `APP_HOST` (produção: `app.agendaflui.com.br`) serve tudo que não é do admin:
  - `/entrar`, `/esqueci-a-senha`, `/redefinir-senha/<token>`, `/convite/<token>`: entrada geral.
  - `/` decide o destino depois de entrar (`auth/destination.ts`): equipe ativa vai ao painel; senão, a loja em que é
    cliente (a última usada ou a ligação mais recente); sem nenhuma, a tela "sem loja".
  - `/painel/**`: painel do negócio. `/painel/comecar`: começo do dono.
  - `/<slug>/**`: área do cliente da loja (grupos de rota `(acesso)` para entrar e cadastrar, `(area)` para o resto).
  - `/conta`: Minha conta (foto, nome, e-mail, senha, Google, Google Agenda, avisos).
- `DEV_HOST` (produção: `dev.agendaflui.com.br`): painel dev.
- `LEGACY_PAINEL_HOST` (opcional): só redireciona (308) o endereço antigo do painel para o `APP_HOST`.
- Nomes de rota do sistema não podem ser slug de loja (`src/shared/reserved-slugs.ts`, espelhado num CHECK do banco).

O link que a loja passa aos clientes é `https://<APP_HOST>/<slug>` (com QR code).

## Pessoa, contas e acesso

- **Uma pessoa, uma conta** (`users`), com senha e/ou Google. A mesma sessão serve à equipe e às lojas em que a pessoa
  é cliente. Um vínculo ativo de equipe por pessoa (o banco recusa o segundo).
- **Cliente** (`customers`) é por loja. Pode ter conta (`user_id`) ou ser "de balcão" (cadastrado pela equipe, sem
  conta). Ao se cadastrar com o mesmo e-mail, a pessoa adota o cliente de balcão. "Usar minha conta" liga uma pessoa já
  existente a outra loja; abrir a página da loja nunca cria vínculo.
- **Equipe**: papéis `OWNER`, `MANAGER`, `PROFESSIONAL`, mapeados a capacidades em `auth/capabilities.ts`. O profissional
  vê só a própria agenda, os próprios números e o próprio perfil. A conta sempre mantém ao menos um dono ativo.
- **Convite e senha**: convite e redefinição de senha são por link, para todos. "Esqueci a senha" também cria a primeira
  senha de quem só tem Google.
- **Código por e-mail** (6 dígitos): cadastro pela loja e troca de e-mail.
- **Suporte ("entrar como")**: o admin entra no painel de uma conta por 60 minutos, com poderes de dono, menos redefinir
  senha de alguém, agir em Minha conta e ver segredos. Tudo vai para a auditoria.

### Regras do Google (login)

Implementadas na função pura `decideGoogle` (`auth/google/decide.ts`). O vínculo é pelo `sub` do Google, nunca pelo e-mail.
Um Google liga no máximo uma pessoa; uma pessoa tem no máximo um Google.

1. Google vinculado: entra na pessoa dona do vínculo.
2. Google não vinculado cujo e-mail é de conta ativa: recusa ("entre com a senha e vincule em Minha conta").
   2b. Se a conta desse e-mail está pendente (convite): vincula, ativa e consome os convites.
3. Convite: o Google só vale com e-mail igual ao do convite e sem vínculo com outra pessoa.
4. Cadastro pelo link da loja: cria a pessoa já vinculada e o cliente na loja (ou adota o de balcão), e segue ao quiz.
5. Google desconhecido na entrada geral: não cria conta (cliente novo entra pelo link da loja).
6. Vincular em Minha conta: só para quem não tem Google, com e-mail verificado igual ao da pessoa.
7. Desvincular: só com senha criada. Desvincular desliga o Google Agenda.
8. Esqueci a senha vale para todos; para quem só tem Google, cria a primeira senha.
9. Troca de e-mail para um diferente do Google vinculado: desvincula o Google e desliga a agenda (com aviso antes).
10. Google sem e-mail verificado: sempre recusado.
11. Sem chaves do Google no painel dev: os botões do Google não aparecem.

Os comentários e testes citam essas regras pelo número.

## Painel do negócio (`/painel`)

Menu conforme capacidade e módulos (`src/ui/shells/painel-nav.ts`):

- **Início**: resumo do dia e lista do que falta configurar.
- **Agenda** (`/painel/agenda`, a URL guarda `visao=dia|semana|lista`, `data`, `profissionais=a,b`, `cancelados=1`, `lista=dia|semana`):
  barra com ‹ data › (o título abre o seletor de data), Hoje, Dia | Semana | Lista, faixa da semana, chips de profissionais
  (só para quem vê todas as agendas), chip Cancelados, em conta de várias unidades os chips "Todas as unidades" e uma por unidade (`unidade=<id>`, limita profissionais e atendimentos; os sem unidade, de antes das unidades, aparecem em qualquer filtro) e o resumo (marcados, concluídos, livres, bloqueios). Dia e Semana são
  uma grade só (64 px por hora no computador, 56 no celular; no celular a semana vira a lista da semana). No computador a agenda usa a largura toda e a altura da tela, e só a grade rola. As cores dos profissionais são a marca da conta girada em passos de matiz, pela ordem dos ids de toda a equipe. Clicar na área vazia
  abre o menu rápido (novo horário ou bloquear, no passo da conta); arrastar nela com o mouse seleciona um intervalo para
  bloquear; clicar num bloqueio o abre; arrastar um atendimento o remarca (também pelo teclado). A cor do cartão é a da
  situação com um profissional e a do profissional com vários. A lista agrupa por dia, com as ações da situação à vista.
  Clicar num atendimento abre o painel (420 px à direita no computador, folha de baixo no celular; Esc fecha; `?ag=` o abre):
  situação, data, hora e duração, pet, cliente com telefone e WhatsApp, profissional, serviços, total e anotações, e as
  ações da situação sempre à vista: Confirmar, Concluir, Falta, Remarcar, Editar, Cancelar, Já estou livre (confirmado, hoje,
  antes de começar, só o próprio profissional ou quem vê tudo) e Desfazer. Concluir e Falta só aparecem depois do início do
  atendimento (antes, Remarcar é a ação principal); Concluir age direto e avisa com um aviso na tela; Falta e Cancelar pedem uma
  confirmação curta. Na lista, Concluir também só vale depois do início. Editar troca pet, serviços, duração, valor e observação na própria folha. Novo horário: dia, hora e
  profissional do clique ficam numa linha ("Mudar" abre os campos); `?acao=marcar&cliente=<id>` (usado na ficha do cliente)
  já escolhe o cliente. Em conta de várias unidades o campo Unidade é obrigatório (vem preenchido pelo filtro) e a lista de profissionais é a da unidade. Bloquear: profissional (quem vê tudo), dia, "Dia inteiro" ou início e fim no passo da grade, e motivo;
  avisa quantos atendimentos o bloqueio atinge. Clicar num bloqueio mostra o período inteiro (um bloqueio de vários dias é um só) e o motivo, e remove depois de confirmar; o resumo o conta uma vez. Sem profissional escolhido (clique na semana com todos à vista), o bloqueio pede que se escolha quem.
  Remarcar mostra os horários livres contando o próprio horário do atendimento como livre.
- **Clientes**: lista, ficha, pets do cliente, arquivar e restaurar.
- **Profissionais**: equipe, convites, papéis, expediente, folgas, serviços de cada um, foto.
- **Serviços**: catálogo com foto (envio no painel; aparece nos cartões do Agendar, e sem foto vale a arte do ícone), preço e tempo (único ou por animal e porte), pontos de fidelidade por serviço.
- **Fidelidade, Banners, Loja**: só com o módulo ligado.
- **Relatórios** (ou "Meus números" para o profissional), com exportação CSV.
- **Configurações**: negócio, aparência (a logo e o símbolo, que se trocam tocando ou arrastando, e as cores com a prévia; com símbolo, é ele que fica no topo do app dos clientes, na página da loja e no painel pelo celular, e sem ele vale a logo), agenda (regras), animais, fechamentos (feriados), avisos.
- **Começar** (`/painel/comecar`): passos do primeiro acesso do dono: loja, marca, animais, serviços (com sugestões do
  nicho), expediente, equipe (opcional) e link da loja (QR e compartilhar).

## Agenda

- Regras da conta (`business_settings`): grade de horários, antecedência mínima, alcance máximo em dias, prazo para o
  cliente mudar ou cancelar, intervalo entre atendimentos, confirmação automática.
- **Só o cliente** segue as regras (grade, antecedência, alcance, prazo, expediente, folgas).
- **A equipe** marca em qualquer minuto, com duração livre (5 a 720 min). Conflito pede confirmação; confirmado, o
  agendamento que sobrepõe um normal vira **encaixe** (`is_squeeze_in`). Encaixe não entra na restrição de sobreposição e o
  cliente não o vê como tal. Quando um normal sai, os encaixes do intervalo são reavaliados.
- **Unidades** (lojas físicas): a conta com 0 ou 1 unidade ativa funciona como sempre. Com 2 ou mais, cada agendamento tem uma
  unidade (o cliente escolhe depois dos serviços; a equipe escolhe ao marcar), o profissional atende nas unidades ligadas a ele (sem
  ligação, em todas) e remarcar mantém a unidade. O dono cadastra as unidades e marca se é franquia no passo "Unidades" do começo da conta (depois de Dados da loja; "Você tem mais de uma loja?", opcional) e depois em Configurações, Unidades (adicionar, editar, subir e descer, arquivar com confirmação, restaurar as arquivadas; o CEP preenche rua, cidade e estado pelo ViaCEP). Arquivar ou desativar uma unidade apaga as ligações dela: quem só atendia nela passa a atender em todas. Mudar o nome ou o endereço reenfileira os atendimentos futuros da unidade no Google Agenda. Nas contas antigas, o passo Unidades do começo conta como feito quando o dono já passou da Loja. Em Editar o atendimento, a equipe troca a unidade entre as que o profissional atende. Na ficha do profissional (aba Dados) e no passo Equipe do começo, "Atende em" marca as unidades (todas marcadas = sem ligação). O painel dev tem a aba Unidades na conta (mesmas ações, auditadas como admin), mostra "N unidades" e "Franquia" na lista de contas e pergunta "É franquia" no assistente de nova conta.
  Em conta de várias unidades: o passo "Qual unidade?" do cliente (abaixo), o filtro de unidade na Agenda, a unidade na ficha e na lista da agenda, no Início do painel, em Meus horários e no detalhe do horário (com link de mapa), no resumo e na comemoração, nos e-mails de aviso (linha "Unidade" com o endereço) e no Google Agenda (`location` é o endereço da unidade, na agenda da equipe e na do cliente). A página pública da loja mostra "Nossas unidades" (nome, endereço com link do Google Maps e telefone). A loja demo vem com duas unidades, Batel e Água Verde.
- Situações: pendente, confirmado, concluído, cancelado, falta. Sem confirmação automática, o pedido do cliente fica pendente.
- Fuso e horário de verão: `docs/TEMPO.md`.

## Nicho pet

- Pets do cliente (`pets`): nome, espécie (cão ou gato), porte, raça, idade, pelagem, cuidados, foto.
- Variantes de preço (`PriceVariant`): `DOG_SMALL` (até 10 kg), `DOG_MEDIUM` (10 a 25), `DOG_LARGE` (25 a 45),
  `DOG_GIANT` (acima de 45) e `CAT`. Gatos são opcionais por conta (`servesCats`); desligados, a variante gato some.
- Serviço com `pricingMode` `SINGLE` (preço e tempo únicos) ou `BY_VARIANT` (por animal e porte, em `service_prices`).
  Elegibilidade, preço e tempo têm uma regra só: `domain/catalog/pricing.ts`.
- Conta nova sempre nasce pet shop. Conta sem nicho funciona com preço único e sem pets.

## Área do cliente (`/<slug>`)

- Para quem não é cliente: página pública da loja (serviços, entrar, cadastrar). Loja inativa: página "indisponível".
- **Cadastro** (`/<slug>/cadastro`), em quiz: nome → e-mail e senha → código enviado por e-mail (a conta nasce e a sessão
  abre) → WhatsApp (`/<slug>/cadastro/whatsapp`, pode pular) → quiz do pet, `volta` ou Início. Ou "Continuar com Google".
- **Quiz do pet** (`/<slug>/boas-vindas`): depois de entrar, loja pet sem pet ativo leva ao quiz (nome, espécie se a loja
  atende gatos, porte, raça, idade, pelagem, cuidados, foto).
- **Menu** (barra de baixo no celular, do topo no computador): **Início**, **Serviços**, **Loja** (só com o módulo Loja) e
  **Mais**. Serviços fica marcado na tela e em todos os passos dela. Mais fica marcado em tudo o que não é Início, Serviços nem
  Loja. O quiz do pet esconde a barra de baixo.
- **Início**, de cima para baixo, cada bloco só quando tem o que mostrar: "Oi, {nome}" com a pílula de pontos (Fidelidade);
  banners em carrossel 16:9 (avança sozinho a cada 5 s só para quem não pediu menos movimento; para ao tocar, rolar, passar
  o mouse ou com a aba oculta); prêmios em carrossel (os que o saldo paga primeiro, depois do mais barato; barra do saldo até
  o custo, "Faltam X pontos" ou "Resgatar", com a mesma confirmação da tela Prêmios; "Últimas unidades" com estoque de 1 a 3);
  os pets (loja pet) com "Adicionar"; e, por último, o próximo horário (completo, com "Ver detalhes" e "Remarcar"; "Ver todos"
  leva a Meus horários), "De novo" (repete o último atendimento) e o chamado "Agendar horário" ("Agendar outro horário" com
  horário futuro). O Início não agenda: "De novo" e o chamado levam a `/<slug>/servicos` (o primeiro já com `?pet=`, `?servicos=`,
  `?unidade=` e `?profissional=`; "De novo" repete a unidade do último atendimento, se ainda ativa).
- **Link de banner**: `https://` abre em nova aba; um caminho da loja (`/loja`, `/premios`, `/servicos`) vale dentro dela
  (`/<slug>/loja`); `/<slug>/...` também vale. `/<slug>/servicos` abre a tela Serviços do cliente; quem não é cliente vai para o
  bloco de serviços da página pública da loja.
- **Remarcar** (`/<slug>/horarios/<id>/remarcar`): numa tela só, cada escolha faz surgir o bloco seguinte logo abaixo, e o que
  já foi decidido continua à vista e editável (mudar uma escolha limpa só o que depende dela). O pet e os serviços são os do
  horário antigo e não aparecem; só profissional (carrossel de rostos; "Qualquer um" primeiro; some quando só um faz os serviços; em conta de várias unidades, só os da unidade do horário, que o resumo mostra e não muda),
  dia (calendário em grade de 7 colunas: dia sem horário em cinza e não escolhível, hoje marcado; ‹ volta à leva anterior e › traz os 28 dias seguintes), horário (Manhã, Tarde e Noite) e o resumo
  com "Remarcar para este horário". Com um profissional que não faz mais o serviço, mostra o bloco do profissional com o aviso.
  Horário tomado no meio do caminho: aviso e sugestões no bloco do horário, mesma chave de idempotência. Remarcou: a comemoração
  (dia e hora em destaque, resumo, "Conectar Google Agenda" ou "Na sua Google Agenda", "Ver detalhes" e "Voltar ao início").
- **Serviços** (`/<slug>/servicos`, item do menu, o único lugar de agendar): o Agendar em um passo por tela, com barra de progresso, seta de
  voltar e a barra "Continuar" (com o resumo da escolha: o total e o tempo nos serviços) acima da navegação. Passos: pet (só com
  2+ pets), serviços (grade de cartões com foto ou a arte do ícone, tempo e preço do porte do pet; mais de um), unidade ("Qual unidade?", só em conta de várias unidades: cartões com nome, endereço e telefone das unidades que têm profissional para os serviços; se só uma serve, é escolhida sozinha e o passo some), profissional (só os da unidade escolhida; some quando só um faz os serviços), dia (calendário em grade: dia sem horário em cinza e não escolhível, ‹ volta à leva anterior e › traz os 28 dias seguintes) e horário (Manhã,
  Tarde e Noite), e o resumo com o recado opcional e "Confirmar horário". Marcou: a comemoração (dia e hora em destaque, resumo,
  "Conectar Google Agenda" ou "Na sua Google Agenda", "Ver detalhes" e "Agendar outro horário", que recomeça sem a pré-seleção).
  Horário tomado volta ao passo do horário com aviso e sugestões, mesma chave de idempotência. A pré-seleção (`?pet=`,
  `?servicos=`, `?unidade=`, `?profissional=`, vinda do Início e dos atalhos; sem unidade válida em conta de várias, o passo da unidade vem antes do profissional): só vale o que é deste cliente e é oferecido ao pet; com um pet só
  (ou loja sem nicho) abre já nos serviços ou no profissional; com 2+ pets abre no pet e guarda os serviços; o que não é oferecido
  cai com o aviso "X não é oferecido para {pet}" (serviço do Clube para quem não é: "X é só para quem é do Clube"). Pet shop sem
  pet leva ao quiz e volta para cá; o "Adicionar pet" do passo do pet também volta para cá. `/<slug>/agendar` (endereço antigo,
  também usado depois do quiz e nos atalhos "Agendar" de pets e horários) leva a `/<slug>/servicos` com a pré-seleção.
- **Horários**: lista, detalhe, remarcar e cancelar dentro do prazo (fora do prazo, mostra o telefone da loja).
- **Mais**: a foto da pessoa no centro, com o botão de câmera para enviar, trocar ou remover, o nome e o e-mail logo abaixo, e um
  menu só: Histórico de horários (abre em Anteriores; Próximos continua na aba), Minha conta,
  Trocar de loja (2+ lojas), Abrir painel (equipe) e Suporte (`agendaflui.com.br/#duvidas`, nova aba). No pé: **Sair** (largura
  cheia; volta à entrada da loja, `/<slug>/entrar`), "Feito com Agenda Flui" e o aviso dos Termos de uso e da Política de
  privacidade (site do Agenda Flui). Prêmios e pets moram no Início; a preferência de e-mail gravada continua valendo, sem tela.
  **Minha conta** (`/conta`) termina com "Excluir minha conta nesta loja", uma linha por loja, que leva a `/<slug>/mais/excluir`
  (a volta é Minha conta).
- O tema segue a marca da loja (cores, logo, símbolo).

## Módulos opcionais

Ligados por conta pelo admin (aba Módulos no painel dev). Desligado, o menu some, a rota dá 404 e os dados ficam guardados.

- **Fidelidade** (`loyalty`): pontos por serviço creditados ao concluir o atendimento (estornados se desfeito), prêmios com
  resgate e entrega, ajuste manual, extrato, ranking opcional. O cliente cancela o próprio resgate pendente (com confirmação) só
  até 30 min depois do pedido, porque depois pode já ter retirado no balcão; a equipe cancela qualquer pendente.
- **Banners** (`banners`): imagens com link no Início do cliente.
- **Loja** (`store`): produtos, categorias e imagens; carrinho, endereços (CEP pelo ViaCEP), frete pela Frenet ou retirada;
  pagamento pelo Mercado Pago (Pix e cartão); pedidos com prazo para pagar e vencimento automático; o dono marca a entrega.
  Estorno é feito no Mercado Pago. Para o cliente: a vitrine mostra cada produto em caixa branca, todas da mesma altura: foto
  quadrada (selo de desconto ou "Esgotado"; no canto de baixo um "+" que põe 1 no carrinho, menos no esgotado), o preço com o
  antigo riscado ao lado e o nome em até 2 linhas, sem separar número e unidade. São 2 colunas no celular, 3 ou 4 no tablet e 4 ou
  5 no computador, o que encher melhor a última linha; o carrinho é um botão redondo com
  selo de contagem, sempre no cabeçalho; a página do produto traz categoria, preço com o percentual, estoque ("Últimas N
  unidades"), quantidade e "Pôr no carrinho" na mesma linha (fixa acima da navegação no celular), formas de receber e "Você
  também pode gostar" (mesma categoria); a vitrine só mostra categorias com produto à venda; o carrinho é de quem o
  encheu; diminuir a quantidade nunca é recusado por estoque (se o estoque caiu, a linha vai ao que há); o pedido recusa preço
  que mudou depois de a tela abrir e recalcula o frete quando a cotação (30 min) venceu.

## Avisos (e-mail)

Por e-mail (SMTP ou Resend). Para o cliente: confirmado, pedido de horário, remarcado, cancelado, lembretes de 24 h e 1 h,
concluído. Para a equipe: novo agendamento, cancelamento, remarcação. Dono e gerente podem receber os avisos de toda a loja
(Minha conta). Cada loja escolhe quais avisos manda (Configurações → Avisos); o cliente escolhe os seus (Mais). Também saem por
e-mail convite, redefinição de senha e códigos.

## Google Agenda

Só envio: os agendamentos de cada profissional viram eventos na agenda Google dele, e os horários de cada cliente viram
eventos na agenda Google do cliente (serviço, pet, loja, endereço, com quem e o link do horário). Os dois acompanham
remarcação e cancelamento. Nada é lido do Google. Liga quem é da equipe ou cliente de uma loja: o cliente pelo botão
"Conectar Google Agenda" no horário (sucesso e detalhe), que volta para a mesma tela; qualquer um em Minha conta, onde também
desliga. Com Google vinculado ao login, a agenda tem de ser desse Google; sem, vale qualquer Google com e-mail verificado que
não seja o login de outra pessoa (a agenda não vincula o login). Não há mais arquivo `.ics`. Os eventos vão para uma agenda
própria, "Agenda Flui", criada no Google da pessoa (a agenda principal dela não é tocada); escopo `calendar.app.created`, que
não é sensível. Entrar, cadastrar-se ou aceitar convite com Google já pede essa permissão e, se a pessoa a deu, liga a agenda
sozinho; quem desliga a agenda em Minha conta não a tem religada pelo login.
Apagar uma conta de vez (painel dev) não tira da agenda os eventos já enviados.
Detalhes técnicos em `docs/ARQUITETURA.md`.

## Painel dev

- **Visão geral**: métricas da plataforma.
- **Contas**: criar (nicho pet, "atende gatos"), dados, equipe, marca, módulos, integrações (Mercado Pago, Frenet), regras,
  auditoria da conta, "entrar como".
- **Situações da conta**: ativa, suspensa e arquivada, sempre confirmando com o nome da conta. Suspender derruba as sessões e
  para a loja, com os dados guardados; arquivar cancela antes a mensalidade no Asaas e derruba as sessões; a arquivada pode
  ser reativada. Só a arquivada pode ser **apagada de vez** ("Apagar de vez"): some tudo da conta (equipe, clientes, pets,
  agendamentos, fidelidade, banners, produtos, pedidos, endereços, cobrança e os arquivos no disco), e a pessoa que só tinha
  vínculo com ela perde o cadastro (quem é de outra loja, mesmo com acesso inativo, fica). Não tem volta. É recusado com
  mensalidade aberta (inclusive cancelamento que o Asaas não confirmou) e com pedido aguardando pagamento (o link do Mercado
  Pago vale até o pedido vencer). Fica só a auditoria, sem a conta, com um registro da exclusão (nome, identificador e quantos clientes,
  agendamentos, pedidos e meses pagos havia); o identificador fica livre para outra conta. Os eventos já enviados ao Google
  Agenda da equipe e dos clientes não são apagados, e o cliente da loja no Asaas continua lá.
- **Cobrança** (`/cobranca`): cobra cada loja pelo Asaas por **planos**. Um plano tem nome, descrição, valor, ciclo (mensal ou anual), forma
  (Pix, boleto, Pix ou boleto, cartão, cartão ou Pix) e fidelidade (0 a 36 meses). Três planos já vêm cadastrados (Mensal, Anual
  mensal e Anual à vista). Na aba **Planos** o admin cria, edita, desativa e apaga (plano em uso só desativa). Editar o plano não muda
  a cobrança já gerada: a cobrança guarda uma cópia do nome, ciclo, forma e fidelidade do momento. A conta recebe um plano no
  assistente de criação ou na aba Cobrança da loja ("Definir depois" deixa sem). Na aba Cobrança da loja o admin escolhe o plano e
  **gera o link de cobrança** (valor do plano ou combinado só com aquela loja, primeiro vencimento, o dia fica fixo de 1 a 28, e o
  documento se faltar); o plano não troca depois: cancela-se a cobrança e gera-se outra. Dá para alterar o valor, receber em
  dinheiro e desfazer, cancelar e estornar. Cancelar dentro da fidelidade avisa a data. Suspender a loja não cancela a cobrança;
  arquivar cancela. Cobrança antiga, feita sem plano, segue funcionando e aparece como "Sem plano (cobrança antiga)". Não há régua de avisos: o admin copia o link e manda.
  Seis números (a receber no mês, recebido no mês, vencido, MRR, inadimplência, próximos 7 dias; quatro levam à lista de meses filtrada) e
  duas abas: **Mensalidades** (um mês por linha, com busca, situação, forma e vencimento na URL; clicar abre a aba Cobrança da loja) e
  **Planos**. A Visão geral tem um bloco Cobrança (o número "Mensalidades vencidas" conta todos os meses vencidos em aberto), a lista de Contas mostra a situação da
  cobrança de cada conta e uma faixa no topo do painel avisa quando o webhook do Asaas está interrompido ou com erro.
- **Teste grátis**: ao criar a conta (etapa Plano) ou na aba Cobrança, o admin escolhe sem teste, 7 dias, 15 dias, 1 mês (de calendário)
  ou outro período (o último dia grátis, até 1 ano à frente). O último dia grátis é a véspera do dia em que a cobrança começa. Na aba Cobrança
  dá para dar, estender (soma ao fim do teste que vale), mudar, encerrar e retirar o teste, também em conta que já existe, enquanto não houver cobrança
  aberta; com o link gerado o teste não muda (cancela-se a cobrança e gera-se outra). O link pode ser gerado durante o teste: o primeiro
  vencimento vem preenchido com o dia em que a cobrança começa (dia 29, 30 ou 31 vira o dia 1 seguinte) e nenhum vencimento fica antes dele, nem ao gerar o link nem ao alterar um mês. O fim do
  teste não bloqueia a loja nem cobra sozinho: a lista de Contas mostra "Em teste até DD/MM" ou "Teste acabou", e a Visão geral lista os testes que
  acabam nos próximos 7 dias e, depois deles, os que acabaram sem cobrança (até 50 linhas, com o total quando há mais), com o contato do dono. O plano pode ficar para depois.
- **Página pública de pagamento** (`/pagar/<token>` no host do app, sem sessão): o link fixo de cada loja com cobrança. Mostra
  só o nome da loja, o primeiro nome do dono, valor, vencimento e mês (ou "Anuidade", no plano anual), mais PIX (QR e copia e cola),
  boleto (linha digitável e PDF) e cartão (abre a fatura do Asaas; nunca recebemos dado de cartão) conforme a forma do plano e a chave PIX da conta. Estados: a pagar (o mês a pagar mais antigo em destaque, os outros
  abaixo), pago (últimos 7 dias), em dia (com "Pagar a próxima agora") e indisponível (token malformado, desconhecido, loja
  arquivada ou sem cobrança ativa: mesma tela). "Já paguei" e a volta para a aba conferem o mês no Asaas (sem consulta
  periódica). Durante o teste grátis a página diz até quando ele vai e quando vence a primeira cobrança. O mês só conta como visto quando o cliente revela o PIX ou abre o boleto.
- **Auditoria** (abas Registros, `/auditoria`, e Sistema, `/auditoria/sistema`): registros de todas as contas com filtros; e o estado do sistema (fila de avisos, falhas recentes com "tentar de novo", banco de dados e execuções do agendador).
- **Configurações** (aba Integrações, `/configuracoes`, com a situação de cada uma): **Google** (`/configuracoes/google`: ID e segredo do cliente OAuth) e **Asaas** (`/configuracoes/asaas`: chave de API, ambiente sandbox ou produção, webhook, multa, juros, janela de "a pagar" e aviso do Asaas, e "Limpar dados de teste" no sandbox).
- **Admins** e Meu perfil (`/perfil`). `/vitrine`: vitrine de componentes (admin logado). Menu: Visão geral, Contas, Cobrança, Admins, Auditoria, Configurações.
