# Publicação

Um contêiner Docker (`Dockerfile` na raiz), porta 3000, no Coolify do dono (proxy Traefik com TLS), com Postgres gerenciado.
Domínios de produção: `app.agendaflui.com.br` (`APP_HOST`) e `dev.agendaflui.com.br` (`DEV_HOST`).

## Como publicar

1. `npm run typecheck && npm run lint && npm test && npm run build` (e, com o banco local, `npm run smoke`).
2. Push na `main`.
3. No Coolify, reimplantar a aplicação. A partida aplica as migrações novas antes de servir.

A landing page não mora aqui: é um site estático em outro repositório, publicado na Hostinger pelo dono (zip da pasta `out/`).

## Requisitos

- Postgres 17 ou mais novo, com a extensão `btree_gist` habilitada (a migração a cria se o usuário puder).
- Proxy que termina HTTPS, preserva o cabeçalho `Host` e acrescenta `X-Forwarded-For`.
- Um volume persistente montado em `/data/storage`.

## Variáveis

Lista completa, uma linha cada, no bloco "Produção" do `.env.example`. Obrigatórias: `DATABASE_URL`,
`APP_SECRET`, `DEV_HOST`, `APP_HOST` (distintos, públicos, sem `https://`), `STORAGE_DIR`. `APP_HOST` é o endereço de tudo que não é do painel dev: entrada, painel da loja, clientes e o link que cada loja passa aos clientes (`https://<APP_HOST>/<identificador>`, com QR code).
`LEGACY_PAINEL_HOST` (opcional) é o endereço antigo do painel: só redireciona (308) para o `APP_HOST`; remova quando os links antigos deixarem de circular.
Atrás do proxy use `TRUSTED_PROXY_HOPS=1`: com 0 o IP do cliente é desconhecido (limites por IP desligados,
auditoria sem IP). A partida avisa no log quando `TRUSTED_PROXY_HOPS` é 0, quando faltam `SMTP_URL` e `RESEND_API_KEY` e quando falta
`NEXT_SERVER_ACTIONS_ENCRYPTION_KEY`. O proxy precisa preservar o `Host` original: as rotas POST do painel dev conferem
`Origin == Host`, e o roteamento por host também usa o `Host` (nunca `X-Forwarded-Host`); se o proxy reescrever o
`Host`, essas rotas recusam o envio. Sem `SMTP_URL` nem `RESEND_API_KEY` o servidor sobe, mas convites e cadastro de clientes não chegam. `RESEND_API_KEY`
substitui o SMTP (vale o Resend se as duas existem) e exige `MAIL_FROM` com o domínio verificado no Resend. Para
conferir o envio, convide uma pessoa na aba Equipe de uma conta: o convite chega por e-mail.
`INTEGRATIONS_MODE` (opcional) escolhe as integrações externas (Mercado Pago, Frenet e ViaCEP): `real` ou `fake`. Em
produção o padrão é `real`: deixe a variável de fora ou use `real`. `fake` só vale em desenvolvimento e teste; em
produção ele impede a partida.
`NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` (base64 de 32 bytes, ex.: `openssl rand -base64 32`) fixa a chave das Server Actions. Com
uma só instância é opcional; com várias é obrigatória, a mesma em todas. Ela fica gravada na saída do build, então precisa estar disponível no build (build arg, que o Dockerfile declara) e na execução (o Coolify a injeta nos dois).
Em produção o servidor manda `Strict-Transport-Security` (1 ano, com subdomínios): não ligue o HSTS de novo no proxy com valor diferente.
O servidor sempre usa HTTPS nos links e cookies `Secure` em produção: sem TLS no proxy o login não funciona.

## Banco

- `DIRECT_URL` (opcional) é a conexão direta, sem pooler: as migrações a usam quando existe. O servidor usa
  `DATABASE_URL`; com `DATABASE_USE_DIRECT_URL=true` usa a direta também (necessário se o pooler, em modo transação,
  não mantiver o fuso UTC; a partida confere isso e recusa com a orientação).
- O `sslmode` vem na própria URL fornecida pela plataforma e segue a semântica padrão do libpq: `sslmode=require`
  cifra sem validar a cadeia. Para validar, a URL deve trazer `sslmode=verify-full` e o certificado da autoridade
  precisa estar disponível ao Node (`NODE_EXTRA_CA_CERTS`). As migrações (motor do Prisma) usam a URL como vem.

## Como o contêiner parte

`scripts/start-production.ts`: valida o ambiente (sem imprimir valores) e a pasta de armazenamento, espera o banco
(até cerca de 60 s), confere fuso/travas/`btree_gist`, roda `prisma migrate deploy` (duas instâncias juntas são seguras: o
Prisma usa trava consultiva do Postgres) e inicia o Next, repassando `SIGTERM`. `MIGRATE_ON_START=false` pula a migração.

Se uma migração falhar, a partida para e as seguintes dão `P3009`. Corrija a causa (os dados que a migração recusou),
rode `prisma migrate resolve --rolled-back <nome-da-migração>` e suba de novo.

## Retenção

O agendador roda uma vez por dia, em lotes pequenos, a limpeza de avisos terminados com mais de 90 dias,
auditoria com mais de 2 anos e eventos do webhook do Asaas já processados com mais de 90 dias (prazos em `src/server/db/retention.ts`). A execução aparece em /auditoria/sistema como "Retenção de dados".

## Saúde

`GET /healthz` em qualquer host: 200 `{"status":"ok"}`, ou 503 `{"status":"degraded"}` se o banco não responder em 2 s.

## Primeiro admin

No terminal do contêiner (Coolify): `npm run admin:create`. Pergunta nome, e-mail e senha (digitada, não aparece).

## Loja de demonstração

A loja fictícia "Vila dos Bichos Pet Shop" (identificador `vila-dos-bichos`, Curitiba) serve para mostrar o app. Duas formas de criá-la:

- **Na partida** (sem terminal): com `DEMO_LOJA=1`, `scripts/start-production.ts` sobe o Next e **só depois de ele responder** em `/healthz`
  roda o roteiro (`scripts/demo-create.ts`) num processo filho separado. O log mostra só linhas `[demo] ...`, sem segredos. Falha ou queda do
  filho nunca derruba nem atrasa o servidor (vai só para o log); `SIGTERM` encerra os dois. Uma trava de sessão no banco
  (`pg_try_advisory_lock`) impede duas instâncias de criarem juntas: a segunda registra no log e sai.
- **No terminal do contêiner**: `npm run demo:create`. Se não houver `DEMO_SENHA`, as senhas geradas aparecem uma única vez, só no terminal.

Os logins são `eduardo.bittencourt@vila-dos-bichos.example` (dono) e `camila.duarte@vila-dos-bichos.example` (cliente principal, a menos que
`DEMO_CLIENTE_EMAIL` esteja definido); toda partida os escreve numa linha `[demo] Logins: ...`, sem senha. Como o `.example` não recebe e-mail, "Esqueci a
senha" não chega a eles: a senha é a de `DEMO_SENHA`.

Variáveis (todas opcionais):

| Variável | O que faz |
|---|---|
| `DEMO_LOJA` | `1` liga a criação na partida. Qualquer outro valor desliga. |
| `DEMO_SENHA` | Senha do dono da loja e do cliente fictício (precisa cumprir as regras de senha; nunca é impressa). Pode ser definida ou trocada depois da primeira partida: a partida seguinte a aplica ao dono e ao cliente `.example` quando a senha deles for outra. Sem ela, as senhas são aleatórias e ninguém as conhece. |
| `DEMO_CLIENTE_EMAIL` | E-mail do cliente principal, com quem o dono mostra o app (precisa ser um e-mail válido). Pode ser definido ou trocado depois da primeira partida: o cliente principal, com pets e histórico, passa para essa pessoa. Se a pessoa já existe, é reutilizada sem mudar senha, nome nem nada dela: só ganha o vínculo de cliente desta loja. Se não existe, nasce sem senha (entra por "Esqueci a senha" ou pelo Google), nunca com a `DEMO_SENHA`. Sem a variável, um e-mail fictício; **tirada depois**, a partida seguinte devolve o cliente principal à pessoa fictícia (nome, e-mail e telefone dela) e a pessoa real sai da loja: veja abaixo. |

O roteiro cria marca própria (logo, símbolo, foto de capa, paleta roxo ameixa `#6B2FA0` com destaque coral `#FF7A59`, bem diferente da do Agenda Flui), endereço e telefone fictícios de Curitiba, retirada e entrega, módulos ligados,
6 serviços por porte com foto, 4 profissionais com foto, 14 clientes (8 com conta e 6 de balcão) com pets de todos os portes e três gatos, agenda de
4 semanas atrás a 2 semanas à frente (com um encaixe e sempre com horário livre), fidelidade, 3 banners e a loja com 14 produtos com foto. As fotos
ficam em `scripts/demo-fotos/` (origem e licença de cada uma em `CREDITOS.md`) e vão na imagem do contêiner; a gravação usa o `STORAGE_DIR` do servidor, com o mesmo
usuário. O cliente principal tem 3 pets com foto, mais de 200 pontos com histórico, visitas concluídas, **um** horário futuro próximo e dois pedidos.
O começo do dono já vem concluído. Não chama nenhum serviço externo (os pagamentos entram pelo mesmo caminho do webhook e o Mercado Pago não é ligado)
e funciona com `INTEGRATIONS_MODE=real`. A compra na vitrine vai só até "Finalizar": sem as credenciais do Mercado Pago (e do Frenet, para entrega) ligadas na
loja, o botão fica desativado e só há retirada. Para mostrar a compra completa, ligue as credenciais de teste dela nas integrações da loja. Os pedidos do
histórico já vêm pagos. Na primeira partida, deixe uns 512 MB de memória livres no contêiner (o tratamento das fotos passa de 300 MB por alguns segundos).

Todo e-mail fictício termina em `@vila-dos-bichos.example`: o TLD `.example` é reservado e nunca recebe correio, e o agendador e o envio de e-mails de
acesso recusam esses endereços (aviso descartado com o motivo `undeliverable`), inclusive os avisos gerados depois. Os avisos para a equipe ficam desligados
e a equipe tem senhas que ninguém conhece. Se algum e-mail da equipe já for ativo em outra loja, o roteiro para com uma mensagem clara e não grava nada.

Rodar de novo não duplica nada: completa o que faltar se a rodada anterior caiu no meio, estende a agenda até 2 semanas à frente (um horário que o dono
remarcou ou tirou não volta), conclui as marcações que já passaram e marca outro horário futuro para o cliente principal se o anterior já passou. Cliente, pet ou
profissional renomeado ou apagado pelo app fica de fora do roteiro, com uma linha no log. A marca (nome, cores, logo, símbolo, favicon, capa) e as
imagens dos três banners do roteiro, que levam o texto nas cores dela, só são reaplicadas quando as do roteiro mudam: aí tudo troca junto, por cima do que o dono
tiver mudado na marca. Banner criado pelo dono, ou cuja imagem ele trocou, nunca é tocado. Os avisos ao cliente são religados em toda partida (ficam desligados durante ela, e voltam ao fim mesmo se ela falhar). Só os avisos enfileirados
pela própria partida são descartados, e as marcações inventadas por ela não vão para a Google Agenda de ninguém, nem para a de quem ligou a dela como cliente principal.

Quando o cliente principal troca de pessoa (variável trocada ou tirada), o cadastro segue com pets, pontos, pedidos e horários para a nova, e a pessoa de e-mail real que
sai fica sem vínculo nenhum com a loja: saem do cadastro a foto, o aniversário, os endereços e as observações; os avisos dela na fila são descartados; as sessões dela
esquecem a loja; e os eventos que já estavam na agenda dela do Google são apagados pelo agendador. A conta dela (nome, senha) não muda. Os pets seguem como estão no
cadastro, inclusive um que ela tenha criado. Se ela já era cliente da loja com cadastro próprio, ele é removido como em "Excluir minha conta nesta loja".

Uma loja apagada ou arquivada por um admin nunca é recriada (a
auditoria de criação sobrevive à exclusão e é o marcador; o log diz que a loja foi apagada). Contas antigas com o identificador `demo` nunca são lidas nem alteradas.

## Backup e restauração

- Banco: `pg_dump --format=custom "$DATABASE_URL" > agendaflui.dump` (use a URL direta se houver pooler).
- Arquivos: copie `/data/storage` (`tar czf storage.tgz -C /data storage`).
- Restaurar: banco vazio, `pg_restore --no-owner -d "$DATABASE_URL" agendaflui.dump`, e `tar xzf storage.tgz -C /data`.

## Não faça

- Rodar o seed de demonstração (recusa em produção sem `SEED_ALLOW_PRODUCTION=1`; não use).
- Subir mais de uma instância sem `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` fixa (base64 de 32 bytes, disponível no build e na execução).

## Coolify

Build por Dockerfile; porta 3000; os domínios no mesmo recurso: `dev.` (painel dev) e `app.` (serve tudo: entrada, painel, clientes e webhook); `painel.` só se `LEGACY_PAINEL_HOST` estiver definido (redireciona o endereço antigo); armazenamento
persistente em `/data/storage`; variáveis acima; verificação de saúde em `/healthz` (o Coolify roda `curl` dentro do
contêiner; a imagem já o traz). O Coolify injeta as variáveis da aplicação também no build: o Dockerfile já conta
com isso. Ao acrescentar um domínio depois de criada a aplicação, confira em General > Container > Labels se há
uma regra `Host(...)` para ele; se faltar, use "Reset To Defaults" e reimplante (sem isso o proxy responde 503).

## Google (login e Google Agenda)

Projeto no Google Cloud: `agenda-flui`.

1. Cliente OAuth do tipo "Aplicativo da Web", com URI de redirecionamento `https://<APP_HOST>/google/retorno`.
2. **Google Calendar API** ativada no mesmo projeto (sem ela, o envio à agenda volta 403 `accessNotConfigured`).
3. Tela de consentimento: usuário "Externo", escopos `openid`, `email`, `profile` e
   `https://www.googleapis.com/auth/calendar.app.created` (não sensível: o app cria a agenda "Agenda Flui" e mexe só nos
   eventos dela; nunca lê o resto). Status **Em produção** (em "Testando" o token de renovação vence em 7 dias). A agenda é
   ligada já no login com Google.
4. No painel dev, Configurações → Google: cole o ID do cliente e a chave secreta. Sem as duas, os botões do Google não aparecem.

Verificação: a marca está em revisão no Google. Nenhum dos escopos é sensível. O app ainda não tem `/privacidade` nem `/termos`; os links da tela
de consentimento apontam para páginas do site.

## Integrações (Mercado Pago)

- As credenciais de cada conta (token e assinatura secreta do webhook) ficam cifradas no banco e só o admin da plataforma
  as grava (painel dev, aba Integrações da conta). O endereço do webhook é por conta, com uma chave secreta de 256 bits
  na URL: `POST https://<APP_HOST>/webhooks/mercadopago/{webhookKey}`.
- Autenticação do aviso: se o cabeçalho `x-signature` vier, ele é verificado com a assinatura secreta da conta e uma
  assinatura inválida dá 401. Se NÃO vier, o aviso é aceito, porque não temos certeza de que o Mercado Pago assina os
  avisos da `notification_url` da preferência: quem autentica é a chave secreta da URL, e o estado do pagamento SEMPRE
  vem da consulta à API do Mercado Pago com o token da conta (o corpo do aviso nunca é lido).
- Prazo mínimo para pagar: 30 minutos (o Pix exige). A preferência vence em `max(prazo do pedido, agora + 30 min)`; um
  pagamento que chegar depois do prazo do pedido segue a regra "pago depois de vencer".
- A varredura do agendador confere os pedidos vencidos com o Mercado Pago por até 60 s por rodada.

### Teste no sandbox antes de abrir a loja

Antes de ligar a Loja para uma conta real, com as credenciais de teste do Mercado Pago e o webhook apontado para o `APP_HOST`:

1. Faça um pedido e pague com Pix no sandbox.
2. Faça outro pedido e pague com cartão de teste.
3. Em cada um, confira no log que o aviso deu 200 (não 401) e que o pedido ficou pago na hora, sem esperar a varredura.

Se o aviso der 401, a assinatura que o Mercado Pago manda não bate com a conferida pelo código: não abra a loja até resolver.

## Cobrança (Asaas)

A plataforma cobra a mensalidade das lojas pela conta do dono no Asaas. Não há variável de ambiente: tudo é configurado no painel dev.

1. No Asaas, gere uma chave de API (Integrações). O sandbox (`api-sandbox.asaas.com`) e a produção (`api.asaas.com`) têm contas e chaves separadas. O Asaas exige `User-Agent` nas chamadas; o app envia `AgendaFlui/0.1.0`.
2. No painel dev, Configurações → Asaas: escolha o ambiente, cole a chave e conecte. A tela guarda a chave cifrada e mostra só os 4 últimos caracteres. Conferimos a conta e a chave PIX dela.
3. Ao conectar, o webhook `https://<APP_HOST>/webhooks/asaas` é registrado sozinho no Asaas, com um token gerado pelo app (nada a copiar). A tela mostra o endereço e a situação do webhook; se ele for interrompido, o agendador tenta reativá-lo e o painel dev mostra uma faixa de aviso.
4. Defina multa, juros e a janela de "a pagar" na mesma tela, confira os planos em Cobrança, Planos, e gere o link de cobrança de cada loja na aba Cobrança dela.
5. O agendador precisa estar ligado (`WORKER_ENABLED=true` em ao menos uma instância): ele reprocessa eventos e faz a conciliação diária.

### Do sandbox para a produção

Comece sempre no sandbox. Antes de trocar para produção:

1. Cancele ou arquive as mensalidades de teste (com mensalidade aberta não dá para desconectar).
2. Ainda conectado ao sandbox, em Configurações → Asaas, use "Limpar dados de teste" (só aparece conectado ao sandbox). Ele apaga cobranças, meses e eventos guardados aqui (os planos ficam) e não muda nada no Asaas.
3. Desconecte o Asaas.
4. Conecte de novo com a chave de produção.

O ambiente e a conta ficam travados enquanto existirem customers ou assinaturas gravados (`billing_env_locked`): os ids do Asaas valem só na conta e no ambiente que os criaram, e misturá-los faria o app tratar cobranças de teste como reais, ou procurar na produção ids que só existem no sandbox. Só é possível trocar a chave por outra da mesma conta e do mesmo ambiente.
