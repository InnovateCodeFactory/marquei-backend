# Plano: login social (Google e Apple) no Marquei Clientes, v3.1 (consenso com o Codex, rodadas 1 a 3)

Data: 2026-12-18. Escopo: `client-app` (iOS, Android, web) e backend unificado (`backend/`, `apps/api-gateway/src/modules/client/auth`). Este arquivo substitui o v1 e o v2. Rodada 2 do Codex: aceitou 9 pontos e objetou em 2, 3b e 12; as três objeções estão incorporadas abaixo (marcadas como R2). Rodada 3: Codex aceitou 2 e 3b; no 12 aceitou a viabilidade (nenhuma FK ou unique impede anonimizar sem apagar) e exigiu os ajustes marcados R3. **Consenso.**

## A. Resposta aos 12 pontos do Codex

| # | Ponto | Posição | Mudança no plano |
|---|-------|---------|------------------|
| 1 | Nonce Apple sem sessão no servidor | Concordo | Nonce/state **emitidos pelo backend** (`POST /client/auth/social/challenge`), guardados em Redis com TTL 5 min e consumo atômico (`GETDEL`). O token só vale se trouxer o nonce emitido. Vale para todos os provedores e plataformas. |
| 2 | Android sem nonce não é seguro | Concordo (conferido: o `GoogleSignin` gratuito só aceita nonce no iOS; no Android só a versão paga) | Google em **todas** as plataformas por **authorization code + PKCE com troca no backend**, `state` e `nonce` vindos do desafio. Android abre o navegador do sistema (Custom Tab) com o client web e volta por App Link `https://app.marquei.app.br/...` (domínio já tem `assetlinks.json`). O backend troca o código (client secret só no servidor). O módulo nativo `@react-native-google-signin` sai do plano. Exige spike em aparelho antes de fechar (seção F). **R2:** o desafio guarda, no servidor, `provider`, `platform`, `clientId`, `redirectUri`, `nonce`, `state`; `social/login` **não aceita** `platform` nem `redirectUri` do cliente (deriva tudo do desafio), compara `state` e consome o desafio de forma atômica. `platform` e `redirectUri` do pedido de desafio são validados contra allowlist. O `assetlinks.json` do app tem hoje o placeholder `SHA256_DA_KEY_DE_PRODUCAO`: antes do spike publicar o SHA-256 real da assinatura do app (lido na Play Console, App integrity), o que já corrige os App Links do Android independentemente do login social. |
| 3 | `link_required` sem garantia definida | Concordo | Tabela `SocialLinkChallenge` (`id`, `userId`, `provider`, `providerSubject`, `emailNormalizado`, `codeHash`, `expiresAt`, `attempts`, `usedAt`), consumo atômico (`updateMany where usedAt null and attempts < 5`), resposta igual exista ou não conta (anti-enumeração), `UserIdentity` criada sob a unique. Código enviado por **e-mail** (o reset atual usa WhatsApp, então precisa de fila e template novos de e-mail no `messaging`). |
| 3b | (meu acréscimo) pré-sequestro | Novo | Cadastro atual não prova o e-mail (`create-customer` não exige validação). Um atacante pode cadastrar o e-mail da vítima com senha dele. **Decisão do usuário (2026-12-18): ao vincular a uma conta existente por e-mail, só se pede o código; a senha antiga é mantida.** O pré-sequestro por e-mail não verificado continua possível para quem cadastrou o e-mail da vítima antes dela (o atacante mantém a senha dele). Risco aceito pelo usuário. Mitigação barata mantida: ao vincular, `TokenService.revokeAllForUser` derruba os refresh tokens. Melhoria futura recomendada: verificar o e-mail no cadastro (`email_verified_at`) e só vincular direto quando verificado. O dono volta pelo provedor ou pelo "esqueci a senha". Decisão de produto na seção E. **R2:** `revokeAllForUser` só remove refresh tokens no Redis (com a senha mantida, o atacante pode entrar de novo, então isto reduz o risco mas não o fecha); o access token já emitido continua válido até expirar (`JWT_ACCESS_EXPIRES_IN`, padrão 15 min) porque o `AuthGuard` só confere a assinatura. Aceito como risco residual **dito com honestidade** (a sessão antiga não renova e cai em até 15 min; ninguém promete "revogação imediata"). Endurecer com `tokensValidAfter` no guard mexe no caminho quente de todas as rotas dos dois apps (D10), fica fora deste escopo. |
| 4 | IDs reais e validação estrita | Concordo | Allowlist de client IDs por env, validada no boot. Validar assinatura (JWKS), `alg` fixo (RS256), `iss`, `aud`, `exp`, `sub`, `azp` (Google), `nonce`. `email_verified === true` ou `"true"` explícito, nunca truthy. Ativação só depois de conferir os IDs nos consoles. |
| 5 | Sessão do app sem `iss`/`aud` | **Discordo como bloqueante** | É a dívida D10, existente e igual para o login por senha. A sessão social usa o mesmo `TokenService`, então não piora. Endurecer exige transição que aceite token antigo (muda produção para os dois apps): item separado, fora deste escopo. Registrado em "fora de escopo". |
| 6 | Corrida e modelagem de `UserIdentity` | Concordo | Uniques `(provider, providerSubject)` e `(userId, provider)`. Criação de Person, User e Identity em transação; `P2002` vira releitura idempotente (mesmo `sub` entra; outro provedor com o mesmo e-mail cai no caminho `link_required`). |
| 7 | "Esqueci a senha" falso sem telefone | Concordo | Texto e UI não prometem recuperação de senha para conta social sem telefone. Recuperação só depois do telefone confirmado. Para e-mail relay da Apple não há casamento por e-mail; a vinculação posterior é por "Vincular conta" logado, no perfil (fase 2). |
| 8 | Telefone obrigatório só na UI | Concordo | Estado no servidor: conta sem `Person.phone` é "perfil incompleto". Use-cases de agendamento e de lista de espera recusam com `PHONE_REQUIRED` (403, código estável). Endpoint autenticado `POST /client/auth/social/complete-phone` valida o código de WhatsApp (serviço já existente) e grava o telefone em transação. Se o telefone já pertence a uma `Person` sem `User` (cliente cadastrado por profissional), o `User` passa a apontar para ela e a `Person` vazia criada pelo login social é removida, como o cadastro atual já faz. Só contas sociais sem telefone são afetadas; binários antigos não geram esse caso. |
| 9 | Binário antigo e módulos nativos | Concordo | Dependências novas: `expo-apple-authentication` (iOS), `expo-auth-session`, `expo-crypto`, `expo-web-browser`. Detecção do módulo em runtime como no `keyboard-controller`; botões só aparecem se o módulo existe e o backend liga o recurso. Exige build novo iOS e Android; OTA não entrega. |
| 10 | Apple na web | Concordo que é decisão de produto | Não decido sozinho: seção E. Custo: Services ID, domínio e retorno configurados na Apple, audiência extra no backend, fluxo de redirect na web. |
| 11 | Ordem de deploy | Concordo | Backend sai de **release branch criada a partir de `origin/main`** com cherry-pick só do necessário (como no hotfix do guard do RevenueCat), migration social isolada e aditiva, `migrate status` limpo em `marquei-dev` antes, backup/snapshot confirmado, deploy só com autorização, depois dos testes em dev e **antes** de qualquer build do app. |
| 12 | Ciclo de vida da identidade e `@IsPublic` com motivo | Concordo | `@IsPublic()` passa a aceitar motivo opcional (compatível; metadata extra) e um spec fecha a lista das rotas sociais. Política v1: sem "desvincular". **R2, entra no escopo:** conferido no código, a tela "Excluir conta" (`profile/delete-account`) tem o botão "Prosseguir com a exclusão" sem `onPress` e o backend não tem rota de exclusão: hoje a exclusão não funciona (pendência de loja que já existe, independente do login social). A Apple exige exclusão dentro do app e, com Sign in with Apple, revogação do token. Por isso a **Fase 0b** (seção F) cria a exclusão de conta antes de liberar a Apple; sem ela a Apple fica desligada, e como a regra 4.8 liga Google a Apple, o login social inteiro espera. |

## B. Desenho final do backend

Rotas novas (contrato antigo intacto), todas em `client/auth`:
1. `POST /client/auth/social/challenge` (`@IsPublic`, motivo: antecede o login): body `{provider, platform}`; devolve `{challengeId, nonce, state}`; grava em Redis, TTL 5 min, uso único. Limite por IP.
2. `POST /client/auth/social/login` (`@IsPublic`, motivo: é o login): Google `{provider:'google', challengeId, state, code, codeVerifier}`; Apple `{provider:'apple', challengeId, identityToken, name?}`. Consome o desafio, troca o código (Google), valida o token, resolve a conta, devolve sessão, `link_required` ou `profile_incomplete`.
3. `POST /client/auth/social/link/confirm` (`@IsPublic`, motivo: vincula antes de haver sessão): `{linkChallengeId, code}`.
4. `POST /client/auth/social/complete-phone` (autenticada).
5. (fase 2, autenticada) `POST /client/auth/social/link` e `DELETE` de identidade, para o perfil.
6. **(R2, Fase 0b, autenticada)** `DELETE /client/profile/account`: confirma a posse (senha, ou novo login do provedor), anonimiza (as linhas continuam porque `Appointment`, `BusinessCustomer`, `WaitlistEntry` e `BusinessRating` as referenciam por id; **R3**: `User.email` vira `deleted+<id>@deleted.invalid` (obrigatório e único com `user_type`), `User.name` vira "Conta removida", `User.password` vira hash aleatório, `document_number` e `push_token` nulos; em `Person`, `email`, `phone`, `document_number`, `birthdate` e `profile_image` ficam `NULL` (os uniques aceitam nulo) e a foto sai do storage; **e as cópias de PII em `BusinessCustomer` (`email`, `phone`, `name`) ligadas a essa `Person` também são anonimizadas na mesma transação**, o que muda a ficha do cliente na visão do profissional: ele passa a ver "Cliente removido" com o histórico intacto, texto a ser avisado no app do profissional. Antes de implementar, fazer o inventário de todo modelo com `personId` ou `userId` e coluna de PII, fixado num spec), apaga push tokens e identidades, revoga as sessões e, se houver identidade Apple, troca o `authorizationCode` do novo login por token e chama `revoke` da Apple. Rota nova; a tela do app passa a chamá-la.

Portas: `GoogleCodeExchanger`, `GoogleIdTokenVerifier`, `AppleIdTokenVerifier`, `SocialChallengeStore`, fakes em memória. Env novo (Joi, validado no boot, sem default): `GOOGLE_LOGIN_CLIENT_IDS` (iOS, web), `GOOGLE_LOGIN_WEB_CLIENT_SECRET`, `GOOGLE_LOGIN_REDIRECT_URIS`, `APPLE_LOGIN_AUDIENCES`. Separados do Calendar.

Migration aditiva: `UserIdentity`, `SocialLinkChallenge`. `User` não muda; conta social recebe hash de segredo aleatório.

Limites próprios em Redis (por IP e por hash do e-mail) em `challenge`, `login` e `link/confirm`, porque o throttler global não funciona (D3).

## C. Desenho do app

- iOS: Apple por `expo-apple-authentication` (nonce do backend); Google por `expo-auth-session` code + PKCE (client iOS, redirect com esquema do client ID invertido), código enviado ao backend.
- Android: Google por Custom Tab, client web, App Link de retorno, código enviado ao backend. Apple não existe no Android (não é exigida).
- Web: Google por `expo-auth-session` (redirect/popup, client web, origem `https://app.marquei.app.br` e `localhost`). Apple conforme decisão E.
- Botões com detecção de módulo e flag do backend. Tela "Complete seu perfil" (telefone) antes do agendamento, com o estado vindo do servidor.
- UI segue `impeccable`, `design-taste-frontend`, `ui-ux-pro-max`; texto pt-BR neutro, sem emoji.

## D. Credenciais e consoles

`credentials/ios/apple-signin.env`, `credentials/ios/google-signin.env` (client ID iOS), `credentials/android/google-web-client.env` (client ID web). Segredos novos, só no `.env` do backend na VPS (nunca no repo nem na pasta de credenciais do app): o client secret do client web do Google e, **R2**, para revogar token da Apple na exclusão, a chave privada "Sign in with Apple" (`.p8` gerado em Keys no Apple Developer) com `APPLE_TEAM_ID` e `APPLE_SIGNIN_KEY_ID`. O login nativo da Apple em si continua sem segredo.
Consoles: Google Cloud (consentimento, clients iOS e Web com os redirects), Apple Developer (Sign in with Apple no App ID e, se Apple na web, Services ID), Play Console só se o spike de Android pedir.

## E. Decisões tomadas pelo usuário (2026-12-18)

1. **Apple na web: fica para depois.** v1 com Google em iOS, Android e web e Apple só no iOS.
2. **Vínculo por e-mail: só pedir o código, manter a senha antiga** (risco de pré-sequestro registrado no ponto 3b).
3. **Android: navegador do sistema + App Link** (código + PKCE, troca no backend), sujeito ao spike em aparelho e ao SHA-256 real no `assetlinks.json`.

## F. Ordem

0a. Publicar o SHA-256 real em `assetlinks.json` (leitura na Play Console; deploy da web só com autorização).
0b. **Exclusão de conta** (rota nova, tela ligada, anonimização, revogação Apple quando a Apple existir). Pode sair antes do login social e resolve a pendência de loja.
0. Spike em aparelho Android: Custom Tab + App Link + troca de código no backend de dev (decide o item E.3).
1. Backend em release branch de `main`: migration, portas, use-cases, rotas, testes, `@IsPublic` com motivo. Revisão independente (Risco ALTO, esforço `high`).
2. Teste em `marquei-dev`; só então deploy em `main` (migration aditiva) com autorização.
3. App em `develop`, build nativo iOS e Android, teste em aparelho; TestFlight e Play interna.
4. Web publicada junto do push na `main`; OTA não entrega esta mudança.

## G. Fora de escopo (registrado)

Endurecer `iss`/`aud` do JWT do app e `tokensValidAfter` no guard (D10), desvincular identidade, outros provedores, throttler global (D3).

## H. Não verificado

Troca de código Google com Custom Tab e App Link no Android real; forma do nonce da Apple com `expo-apple-authentication` 58 (cru x SHA-256); valores dos client IDs (ainda não criados).

## I. Estado da implementação (2026-12-18, nada commitado, nada em produção)

**Feito, em `develop` (árvore de trabalho):**

- Backend: migration `20261218120000_social_login` (aditiva, idempotente, aplicada e conferida por `migrate diff` num Postgres descartável), rotas `client/auth/social/*`, `DELETE client/profile/account`, `GET client/profile/account/security`, guard `PHONE_REQUIRED` em agendar e lista de espera, lista fechada de rotas públicas com teste, redação de log. 298 specs passam (inclui integração Prisma contra banco descartável).
- App: botões Google (iOS, Android, web) e Apple (iOS), tela de código do vínculo, tela de telefone, exclusão de conta ligada ao backend, `app.json` com `usesAppleSignIn` e plugin `expo-apple-authentication`.
- `assetlinks.json` conferido: o publicado em produção já traz o SHA-256 real; a cópia do repo foi alinhada.

**Desvios do plano v3.1:** código do vínculo reaproveita `MailValidationService` (request_id = `SocialLinkChallenge.id`); `PHONE_REQUIRED` por guard de rota, só para contas com `UserIdentity`; exclusão bloqueia (409) com agendamento futuro ativo e, com Apple ligada e revogação configurada, exige o `authorization_code` da Apple; variáveis de ambiente do social são todas opcionais (sem elas o recurso fica desligado, meia configuração derruba o boot).

**Falta para ligar (nada disso foi feito):**

1. Google Cloud: tela de consentimento, client iOS e client Web (com segredo) e os redirects permitidos.
2. Apple Developer: Sign in with Apple no App ID e chave de Sign in with Apple (`APPLE_SIGNIN_KEY_ID`, `APPLE_SIGNIN_PRIVATE_KEY`, `APPLE_TEAM_ID`).
3. VPS `.env` (com autorização): `GOOGLE_LOGIN_IOS_CLIENT_ID`, `GOOGLE_LOGIN_WEB_CLIENT_ID`, `GOOGLE_LOGIN_WEB_CLIENT_SECRET`, `GOOGLE_LOGIN_ANDROID_REDIRECT_URI` (`https://app.marquei.app.br/auth/google-android`), `GOOGLE_LOGIN_WEB_REDIRECT_URIS` (`https://app.marquei.app.br/auth/google-web`), `APPLE_LOGIN_AUDIENCES` (`com.innovatecode.marqueiclientes`).
4. App: `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID` no perfil `production` do `eas.json` e no build da web (Dockerfile), depois do client iOS existir.
5. Deploy: backend em release branch de `origin/main` com cherry-pick (a anonimização toca modelos só de `develop`, como `WaitlistEntry` e `ReminderJob`, então o recorte precisa respeitar isso), `migrate status` limpo em `marquei-dev`, deploy só com autorização; depois build nativo iOS e Android (OTA não entrega módulo nativo) e a web no push da `main`.
6. Teste em aparelho real: Custom Tab + App Link no Android (spike do item E.3), forma do nonce da Apple, popup do Google no Safari, binário antigo sem o módulo da Apple.

**Dívida aceita:** arquivo de avatar que falha ao apagar do storage na exclusão fica órfão (só há `warn`); desvincular identidade; `iss`/`aud` do JWT do app.
