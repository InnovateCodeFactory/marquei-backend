# Testes e qualidade

Estado hoje (V, 2026-12-17): Jest configurado em `package.json` (`testRegex: .*\.spec\.ts$`, `maxWorkers: 2`), **sem script `test`**, 13 specs para cerca de 578 arquivos `.ts`, nenhum gate no deploy. As técnicas abaixo vêm do `gestao` (`bureau-ms`, `nf-ms`, `sso`, `backoffice-back`, `banking`) e entram em código novo e em código tocado, sem exigir cobertura retroativa.

## Regras

- Toda feature nova leva spec junto. Bug corrigido deixa um teste de regressão.
- Rodar teste focado no módulo tocado (`npx jest <caminho>`), nunca a suíte inteira por reflexo, a menos que a mudança seja cross-cutting.
- Nunca reduzir escopo de teste para "passar mais rápido". Nunca `--no-verify` sem pedido explícito.
- Teste verifica **resultado**, não que um mock foi chamado, salvo quando a interação é o contrato (idempotência de fila, DLQ, parâmetros da chamada ao Stripe).
- **Nomear o teste pelo achado**: `describe('limite global por IP (D3)')`. Cada falha de segurança corrigida deixa um teste com o id do registro de dívida ou da auditoria. É barato e rastreável.

## Prioridade para os testes que faltam

1. Guards e throttler (`AuthGuard`, `RevenueCatWebhookGuard`, `SafeThrottlerGuard`, CSRF: já existe `csrf.guard.http.spec.ts` como modelo).
2. Handlers de webhook Stripe e RevenueCat (hoje 0 specs em `apps/payment`).
3. `create-appointment` e reagendamento (conflito de horário, recorrência, timezone).
4. Filas e idempotência.

## Técnicas a usar

- **Spec de segurança por reflection**: varre todo `*.controller.ts`, lê o metadata das rotas e falha se uma rota nova é `@IsPublic` ou `@SkipThrottle` sem estar numa lista de exceções com o motivo. Inclui um teste que exige encontrar mais de N rotas, para o spec não passar vazio. Modelo no `gestao`: `backoffice-back/src/security/decorator-coverage.spec.ts`.
- **Testes guardrail que leem o código-fonte** e viram regra: "`professional/` não importa de `client/`", "controller não acessa Prisma", "todo `@RabbitSubscribe` declara DLX". Allowlist exata para não apodrecer. Modelo: `sso/src/native-auth-handler-exposure.spec.ts`.
- **Spec HTTP com guards reais e controller falso** para provar que o guard bloqueia.
- **Fake de provedor com falha injetável** (WhatsApp, Google Calendar, e para Stripe avaliar `stripe-mock` ou o CLI): servidor local com `failNext(match, falha)` e falhas de timeout, reset, HTML no lugar de JSON, JSON inválido, 5xx, 429, 401. Para webhook: no prazo, atrasado, duplicado, fora de ordem, nunca chega, confirmado e depois negado, assinatura ruim, timestamp velho. Modelo: `bureau-ms/test/support/fake-consultas-api.ts`.
- **Guard de rede de teste**: no `jest.setup`, recusar conexão a host fora de uma lista (localhost, rede docker, MinIO) antes do DNS. Teste nunca fala com Stripe, Google ou WhatsApp reais, mesmo com chave live no `.env`.
- **Concorrência**: "50 reservas concorrentes para 5 vagas = 5 vencedores" (modelo: `bureau-ms/.../credit-ledger.int.spec.ts`). Serve para conflito de horário de agenda.
- **Relógio fixo** (`ClockPort`) para timezone, recorrência e expiração; use-case recebe `now` por parâmetro.
- **Fakes em memória por porta** (`modules/<x>/testing/*.fakes.ts`) em vez de mock de Prisma.
- **Teste contra broker real** (RabbitMQ em container) para fila nova: ACK depois da transação, retry, DLQ.
- Spec de env: as chaves obrigatórias e as removidas não voltam a mudar sem o teste falhar; defaults de teste em `jest.setup.ts` com `??=`.

## Gates desejados no CI de PR (hoje não existem, D4)

Typecheck (`tsc --noEmit`), ESLint **sem** `--fix`, `jest`, `prisma migrate deploy` e `migrate diff --exit-code` em Postgres descartável, com Redis e RabbitMQ de verdade nos testes de integração. Começar não bloqueante e passar a bloqueante quando a suíte tiver substância; **não** copiar o `allow_failure: true` que o `nf-ms` deixou no job de checagem.

## Lint

O `.eslintrc.js` legado só tem `recommended` e `no-explicit-any` desligado, e não roda com ESLint 9 (D5). Plano: `eslint.config.mjs` com `recommendedTypeChecked`, `no-floating-promises` e `no-misused-promises` (promessa flutuante em NestJS é bug silencioso de fila e pagamento), regras novas ligadas por lista de arquivos ou congeladas com `--suppress-all`, e regra estrutural (`no-restricted-imports` de Prisma em use-case e domain, `no-restricted-syntax` para `try/catch` e `@Res` em controller). Regra nova entra como `warn` e por pasta; `max-lines` global agora travaria os 202 use-cases existentes.
