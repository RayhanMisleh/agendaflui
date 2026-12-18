# Pendências

Só o que está aberto hoje. Tirar daqui o que for resolvido.

## Externas e decisões

- Google: verificação da marca em andamento. Ver `docs/PUBLICACAO.md`.
- App nativo (repositório irmão `app/`): parado. Não funciona com este backend, que não tem mais rotas para ele.
- Páginas `/privacidade` e `/termos` não existem no app (os nomes estão reservados).

## Unidades

- Relatórios sem filtro por unidade (somam todas as unidades da conta).
- Mudar o atendimento de unidade e de profissional ao mesmo tempo não existe: quem só atende numa unidade não passa para a outra por Remarcar nem por Editar (cancelar e marcar de novo).

## Antes de abrir a Loja para uma conta real

- Mercado Pago, Frenet e ViaCEP reais nunca foram chamados (só as versões falsas). Rodar o teste no sandbox de
  `docs/PUBLICACAO.md` (Pix, cartão, webhook com `x-signature`).
- Sem avisos por e-mail de pedido, pagamento e resgate; sem estorno automático; boleto fora do checkout.
- Sem rotação da chave de cifra dos segredos de integração (derivada do `APP_SECRET`).

## Cobrança (Asaas): precisa da conta sandbox real do dono

Nada disso foi rodado contra o Asaas de verdade (só o `FakeAsaas`). Roteiro de aceite, no sandbox:

- Conectar em Configurações → Asaas (chave de sandbox): conta e chave PIX conferidas, webhook registrado e situação "ativo".
- Gerar o link de cobrança de uma loja de teste (CPF/CNPJ válido) com cada um dos três planos e ver o primeiro mês e a página `/pagar/<token>`.
- Plano anual (`cycle: YEARLY`) e forma `UNDEFINED` (cartão ou Pix): o Asaas aceita, a fatura (`invoiceUrl`) abre e o webhook traz a forma escolhida.
- Pagar um mês por PIX e outro por boleto no sandbox: o webhook chega e o mês fica pago na hora, sem esperar o agendador.
- Fluxo de atraso: mês vencido, multa e juros.
- Estorno: sequência de status e eventos, e como o mês aparece.
- Recebimento em dinheiro e desfazer; pagar em dinheiro e chegar `PAYMENT_OVERDUE` atrasado.
- Cancelar a mensalidade e arquivar a loja (os meses pendentes somem ou ficam no Asaas?).
- Formato de `expirationDate` do PIX (`pix-expiry.ts` assume `AAAA-MM-DD HH:mm:ss` em Brasília) e de `SUBSCRIPTION_*` e do `id` do evento.
- `DELETE /payments/{id}` (GET com `deleted: true`, evento `PAYMENT_DELETED`) e `PUT /payments/{id}` em mês gerado por assinatura e em mês vencido.
- Boleto com chave PIX devolve `pixQrCode`, inclusive vencido.
- Com quantos dias de antecedência o Asaas gera o mês seguinte da assinatura (esperado: cerca de 40 dias; conferir a geração e o "a pagar" em até 10 dias).
- CNPJ alfanumérico está bloqueado para cobrança até confirmar que o Asaas o aceita.
- Antes da produção: "Limpar dados de teste" e conectar com a chave de produção (`docs/PUBLICACAO.md`).

## Conferir no navegador (nenhum agente abre navegador; só há testes e `npm run smoke`)

- Telas a 360–375 px, foco nos diálogos, movimento reduzido, cor de loja muito clara.
- Agenda: arrastar a ficha (mouse, teclado, folha), confirmação de conflito e encaixe na grade; menu rápido, painel do atendimento e folhas no celular com toque real; remover bloqueio pela grade.
- Cadastro pela loja até o quiz do pet; agendar, remarcar, cancelar fora do prazo; "Conectar Google Agenda" com o Google de verdade no celular (Android e iPhone).
- Loja até o Mercado Pago de teste; excluir a conta na loja (com senha e só com Google).
- `/painel/comecar` completo; envio de logo, foto da equipe e imagens; CSV de relatórios.
- Cobrança: página `/pagar/<token>` no celular (QR, copiar PIX e linha digitável, abrir o boleto, "Já paguei"); as telas Configurações → Asaas e Cobrança (abas Mensalidades e Planos, tabelas e a faixa de aviso) e a aba Cobrança da loja em tela estreita.

## Produto (decisões a revisar)

- O sucesso do agendamento não mostra os pontos a ganhar.
- O quiz guarda "Sem raça definida" como texto em `breed`.
- Enviar a logo no passo Marca do começo recarrega a página e perde cores não salvas.

## Técnicas

- Segurança: CSP completa com nonce (hoje só `frame-ancestors`) e cookies com prefixo `__Host-`.
- Medir com tráfego real: limite geral por IP, tamanho do pool, espera da trava por profissional (até 15 s).
- PgBouncer em modo transação pode ignorar `-c timezone=UTC` (a partida confere e recusa).
- Telefone estrangeiro sem `+` com 10 ou 11 dígitos é tratado como brasileiro.
- Relatórios: `byDay` agrega dia a dia (até 366 consultas); `orders` sem índice em `paid_at`.
- `isUniqueViolation` olha só o código `P2002`, sem conferir qual índice.
- `labelOfMinute` (`ui/components/agenda/drag-math.ts`) repete `minuteLabel` do servidor.
- `scripts/dev.ts` registra `SIGINT`/`SIGTERM` só depois de subir banco e Next: Ctrl+C na partida deixa o banco ligado.
- Agenda no celular com uma coluna: seta do teclado pode mover a prévia para coluna oculta (`use-drag-reschedule.ts`).
- `Tabs` com `href` sem `aria-current`; `Dialog` intercepta Esc de filhos.
- Falha de disco na rota `/arquivos` vira 404 sem registro.

## Desenvolvimento local

- O banco embutido (`.local/pg`) pode ficar com uma migração marcada como falha. Se acontecer, `npm run db:reset` e
  `npm run dev` de novo.
