# Agenda do painel no padrão da SANS

## Intenção
O dono achou a agenda dos profissionais confusa e pouco prática. Ele quer a mesma estrutura da agenda do painel da SANS
(`/Users/ray/Documents/Developer/lrm/sans-company/painel/src/admin-legacy/pages/agenda/`), trazida por completo para o
AgendaFlui, mais rápida e testada. Quem usa: dono, gerente e profissional, no celular (balcão) e no computador.

## Objetivos
- Uma grade horária de verdade, igual à da SANS, em Dia e Semana, mais uma Lista.
- As ações do atendimento à vista, em um toque, sem `<details>` escondido.
- Criar horário e bloqueio a partir do lugar clicado na grade.
- Carregar mais rápido (menos consultas, nada em série sem motivo).
- Tudo coberto por testes de unidade, integração e telas.

## Fora do escopo
- Mudar regras de agendamento, de encaixe, de fidelidade, de avisos ou do Google Agenda: só se usam as funções de domínio que já existem.
- Comanda de produtos e desconto da SANS (o AgendaFlui não tem isso no atendimento).
- Área do cliente.

## Anti-objetivos
- Perder um recurso que o AgendaFlui já tem: arrastar para remarcar (computador e teclado), encaixe com confirmação,
  "Já estou livre", desfazer conclusão/falta, cadastro rápido de cliente e pet, vagas pelo porte do pet, motivo do fechamento só para quem pode.
- Quebrar os links `/painel/agenda?data=…&ag=…` (Google Agenda e Início) e `?acao=marcar|bloquear`.
- Conta de fuso na tela: o servidor continua entregando minutos e rótulos (docs/TEMPO.md).

## Abordagens consideradas
1. **Portar a SANS como cliente que busca a semana inteira por API e troca de dia sem ir ao servidor.** Mais fiel, mas cria
   uma API nova, cache no cliente e duplica regras de escopo que hoje vivem nas páginas de servidor.
2. **Manter a página de servidor (URL como estado) e trocar a interface pela estrutura da SANS, carregando a semana de uma vez
   no servidor.** Escolhida: reaproveita `getAgendaPage`, `tenantAction`, escopo e testes; a troca de dia usa `<Link>` com prefetch
   e uma carga barata.
3. **Só retocar o visual atual.** Não atende ao pedido.

## Como fica (estrutura da SANS adaptada)

### Barra do topo
- ‹ título da data › com um `input type="date"` invisível sobre o título, e **Hoje** (destacado quando já é hoje).
- Seletor segmentado **Dia | Semana | Lista**. No celular (< 48rem) não há Semana em grade: a URL `visao=semana` cai em Lista da semana.
- Lista tem sub-seletor Dia/Semana (`lista=dia|semana`).
- **Faixa da semana** (WeekStrip) em Dia e Lista: 7 pílulas com dia, número e contagem de atendimentos não cancelados;
  dia fechado com opacidade; no celular rola e centraliza o dia escolhido.
- **Profissionais** (só para quem vê todas as agendas, com mais de um): chips com iniciais/foto e bolinha de cor.
  Sem filtro = todos. Clique liga/desliga (`profissionais=id1,id2` na URL; `profissional=id` antigo continua aceito).
  Profissional só vê a própria agenda, sem chips.
- Botões **Marcar horário** e **Bloquear** no computador; FAB "+" no celular com as duas opções.
- Linha de resumo: "N marcados · N concluídos · N livres · N bloqueios" (livres em janelas do passo da grade).
- Chip **Cancelados** (mostrar/esconder, `cancelados=1`), cancelados atrás e apagados.

### Grade (Dia e Semana)
- CSS grid: coluna de horas de 48px + colunas `minmax(minCol,1fr)`; cabeçalho e horas fixos; rolagem só dentro da grade.
  minCol: 112 na semana, 200 (computador)/168 (celular) no dia com várias colunas, 160 com uma.
- Dia: uma coluna por profissional visível. Semana: uma coluna por dia (seg–dom), com os atendimentos dos profissionais filtrados.
- 64px por hora no computador e 56 no celular; linhas de hora, meia hora e 15 min com opacidade decrescente.
- Janela: expediente + eventos com 1 h de folga, horas cheias, mínimo 8 h, padrão 09–20 sem dados.
- Ao abrir rola até agora − 30 min (hoje) ou até o início do expediente.
- Fora do expediente e folga: hachurado cinza. Coluna sem expediente toda hachurada com "Sem expediente". Dia fechado: aviso e hachurado.
- Bloqueios: hachurado na cor de perigo, borda esquerda de 3px, motivo; **clicáveis** (abre a folha do bloqueio com remover).
- Linha do agora só na coluna de hoje.
- Sobreposição estilo Google: clusters, primeira coluna livre, largura dividida; cancelados ocupam a largura toda, atrás.
- Cabeçalho da semana: dia abreviado e número (círculo preenchido em hoje), clique abre o dia. Cabeçalho do dia: cor, avatar e nome
  do profissional e um botão "Bloquear o dia".
- Cartão do atendimento: fundo `color-mix(cor 18%, card)`, borda esquerda de 4px na cor. Cor = situação com um profissional
  (pendente aviso, confirmado marca, concluído sucesso, falta/cancelado neutro) e cor do profissional com vários.
  Conteúdo por altura: compacto (<36px) "HH:mm pet"; normal pet (ou cliente) em negrito + serviço; espaçoso (≥72px) + "HH:mm – HH:mm" e cliente.
  Selo Encaixe. Cancelado riscado.
- Área vazia: clique arredonda para o passo (`rules.slotStepMin`, fallback 30) e abre o menu rápido (popover no computador,
  folha no celular): "Novo horário às HH:mm" e "Bloquear horário". No passado, só bloquear não faz sentido: mostrar só "Novo horário".
- Arrastar na área vazia (só mouse, limiar 8px) seleciona um intervalo e abre o bloqueio já preenchido.
- Arrastar um atendimento continua remarcando (mouse/caneta/teclado), com a confirmação atual.

### Lista
Agrupada por dia (cabeçalho fixo), cartões em 1/2/3 colunas: hora grande, duração, situação, pet e cliente, profissional,
serviços, valor, e botões rápidos da situação (Confirmar / Concluir / Cancelar) e WhatsApp. Bloqueios numa seção à parte.
Vazio: "Nenhum atendimento neste período."

### Painel do atendimento
Painel lateral de 420px no computador, folha de baixo no celular, Esc fecha (o `?ag=` na URL continua abrindo).
Cabeçalho com data longa, "HH:mm – HH:mm", situação, duração. Pet, cliente com telefone e **WhatsApp**, profissional,
serviços com preço, total, pedido do cliente, anotação.
Ações sempre visíveis, por situação: Confirmar; Concluir; Falta; Remarcar; Cancelar; Já estou livre (só o próprio profissional
ou quem vê tudo, hoje, antes de começar); Desfazer conclusão/falta. Concluir não abre diálogo se não houver nada a decidir;
Cancelar e Falta pedem confirmação curta. **Editar** abre a edição (pet, serviços, duração, valor, observação) na mesma folha, sem `<details>`.

### Folhas
- **Novo horário**: mesmo fluxo de hoje, mas o resumo "dia, hora e profissional" vem preenchido do clique e fica recolhido
  numa linha (tocar para mudar). `?acao=marcar&cliente=<id>` já escolhe o cliente (usado na ficha do cliente).
- **Bloqueio**: profissional (quem vê tudo), dia, "Dia inteiro" ou início/fim em selects no passo da grade, motivo.
  Vem preenchido do clique/arraste. Aviso de atendimentos afetados como hoje.
- **Bloqueio existente**: horário, motivo e **Remover** (com confirmação).
- **Remarcar**: passa `rescheduling` ao buscar horários (o próprio horário fica livre).

### Dados e desempenho
- `getAgendaPage` carrega a semana inteira de uma vez (uma chamada a `getAgenda` para seg–dom) e calcula dia, semana, lista e
  resumos a partir dela; sem `getDaySummary` em laço.
- `cache()` do React (por requisição) em `staffScope`/`ownProfessionalId` e `getSchedulingRules`; leituras independentes em `Promise.all`.
- Tirar o `getPainelContext` descartado da página da agenda e do Início.
- Usar `page.step` na tela.
- Ações seguem `tenantAction('view_own_agenda')`; remover bloqueio pela agenda com a mesma permissão de hoje (`removerBloqueio`).

## Decisões deixadas ao construtor
Nomes de componentes e arquivos, divisão em componentes, paleta das cores de profissional (8 cores derivadas do tema),
textos curtos em pt-BR no tom do produto, organização do CSS em `planner.css`. Código antigo substituído deve ser apagado.
Atualizar `docs/PRODUTO.md`, `docs/ARQUITETURA.md` e `docs/PENDENCIAS.md` com o estado atual.
