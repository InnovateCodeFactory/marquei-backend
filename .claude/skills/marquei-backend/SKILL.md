---
name: marquei-backend
description: Mapa rápido do backend NestJS do Marquei — os 4 apps, os módulos professional/client dedicados a cada app mobile, padrão de feature (controller/module/use-cases/dto) e comandos. Use sempre que for navegar, editar ou explicar código deste repo.
---

# Marquei Backend — NestJS monorepo

4 apps + 1 lib compartilhada. Serve os dois apps mobile (`app` = profissional, `client-app` = cliente final) a partir do mesmo `api-gateway`. Ver regras obrigatórias em [`AGENTS.md`](../../AGENTS.md) e regras técnicas completas em [`CLAUDE.md`](../../CLAUDE.md) — este arquivo é só o mapa rápido de navegação.

## Os 4 apps

| App | Porta | O que é |
|---|---|---|
| `api-gateway` | 3000 | API HTTP principal — quase tudo mora aqui |
| `messaging` | 3001 | mensageria |
| `payment` | 3002 | pagamentos |
| `scheduler` | 3003 | jobs/agendamento |

Portas conforme `docker-compose.prod.yml` (`PORT=`). **O código diverge**: `messaging/src/main.ts:15` escuta 3002 e `payment/src/main.ts:15` escuta 3001, fixas, ignorando `PORT` (D15 em `.claude/rules/known-debt.md`). Não confiar na tabela para probe de saúde antes de corrigir.

## Dentro do `api-gateway`: qual módulo é de quem

- `modules/professional/` → **repo `app`** (profissional). Feature nova pro app do profissional entra aqui.
- `modules/client/` → **repo `client-app`** (cliente final). Feature nova pro app do cliente entra aqui.
- `modules/innovate-connect/` → painel admin interno.
- `modules/webhooks/` → webhooks externos (Stripe etc.).
- **Nunca importar de `professional/` dentro de `client/` nem o contrário.** Código comum sobe pra `libs/shared`.

## Padrão de feature (sempre)

```
modules/<professional|client>/<feature>/
  <feature>.controller.ts   # fino — DTO in, use-case, response out
  <feature>.module.ts
  dto/
  use-cases/<ação>.use-case.ts
```

Ao criar feature nova, replicar essa estrutura — não inventar variação.

## Comandos

```bash
pnpm start:dev   # pnpm build   # pnpm format   # (pnpm lint está quebrado hoje: ESLint 9 sem flat config; não existe script test, usar npx jest <caminho>)
# se o pnpm global falhar nesta máquina: node_modules/.bin/nest start --watch
pnpm prisma:generate
pnpm db:push          # ⚠️ nunca contra produção sem confirmação explícita
docker compose up      # rabbitmq + redis locais
```

## Antes de editar

1. Explorar com `codegraph` (`codegraph_explore`), antes de grep/find. Este repo **ainda não tem `.codegraph/`**: não criar sozinho, pedir ao usuário para rodar `codegraph init`. `cocoindex-code` e `graphify` estão aposentados (2026-11-29); `.cocoindex_code/` é resíduo. Sem índice, Grep/Read pontuais.
2. Ler as regras em `.claude/rules/` que cobrem a tarefa (`workflow`, `architecture`, `security`, `migrations`, `testing-quality`, `webhooks-and-payments`, `ops-deploy`) e conferir `known-debt.md` para não tropeçar em dívida conhecida.
3. Rota pública precisa do decorator `@isPublic` — ausência de guard não é o padrão aqui, o guard global é `AuthGuard`.

## Não fazer (resumo — ver CLAUDE.md pra lista completa)

- Não rodar `prisma db push`/migração contra produção sem confirmação explícita.
- Não dar push/merge em `main` nem rodar `pnpm deploy-prod` sem confirmação explícita — dispara deploy real dos 4 serviços.
- Não colocar lógica de negócio em controller.
- Não criar dependência cruzada entre `modules/professional` e `modules/client`.

## Skills e agents específicos deste repo

| Skill/agent | Quando usar |
|---|---|
| `prisma-schema-safety` (skill) | Antes de editar `prisma/schema.prisma` ou rodar `prisma format`/`migrate dev` |
| `rabbitmq-queue-contract` (skill) | Criar/alterar producer (`RmqService`) ou consumer (`@RabbitSubscribe`): DLQ, idempotência, classificação de erro. Só a fila de lista de espera segue hoje, mas é obrigatório daqui pra frente |
| `webhook-inbound-safety` (skill) | Criar/alterar/revisar endpoint de webhook (Stripe, RevenueCat) ou o consumer do evento. RevenueCat autentica por guard (D1, aguardando deploy); Stripe está desativado (D2) |
| `stripe-billing-safety` (skill) | Tocar em `Payment`, `CustomerPlanSubscription`, assinatura Stripe, ponte RevenueCat |
| `provider-contract-safety` (skill) | Integração com provedor externo (Stripe, Google Calendar, WhatsApp, Mapbox, SMTP): porta, cliente, mapa de erro, credencial, fake em teste |
| `queue-boundary-reviewer` (agent) | Revisar diff que mexe em fila RabbitMQ, antes do merge |
| `security-reviewer` (agent) | Revisar diff de auth, guard, webhook (Stripe/RevenueCat), ou qualquer rota que acesse recurso de outro `businessId`/`customerId` |
| `test-writer` (agent) | Gerar teste real (Jest) pra use-case/endpoint com cobertura fraca |
