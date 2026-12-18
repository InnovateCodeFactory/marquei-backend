# Operação, deploy e observabilidade

O Marquei roda em **VPS direta com Docker Compose** (`docker-compose.prod.yml`, `run/prod-up.sh`), sem Kubernetes. As ideias do `gestao` (que usa Kubernetes) foram traduzidas para esse modelo. Nada aqui autoriza executar deploy: ver `.claude/rules/workflow.md`, seção 6.

## Como o deploy funciona hoje (V)

Push em `main` dispara `.github/workflows/deploy.yml`: detecta quais apps mudaram (`.github/scripts/detect-changes.sh`, testado por `detect-changes.test.sh`), builda e publica imagens no GHCR, roda o `migrator` (`prisma migrate deploy`) e sobe os containers por SSH na VPS. Não há job de teste, lint nem typecheck antes (D4), e a autenticação SSH é por senha (`sshpass`) com `StrictHostKeyChecking=no` (D8).

## Alvo de melhoria, em ordem de risco

1. **Health e readiness** (D6): `GET /health/liveness` sempre 200 e `GET /health/readiness` que checa Postgres, Redis e RabbitMQ e devolve **503 de verdade** quando uma cair (o `sso` do `gestao` corrigiu uma versão que sempre devolvia 200). Rotas `@IsPublic` e `@SkipThrottle`, sem lógica de negócio. `HEALTHCHECK` no `Dockerfile` e `healthcheck` no compose.
2. **`enableShutdownHooks()`** em todo `main.ts`: o `docker compose up -d` envia SIGTERM; sem o hook os consumers RabbitMQ e o Prisma são cortados no meio (reentrega, trabalho pela metade).
3. **Deploy verificável**: imagens por SHA (o workflow já publica a tag SHA, o compose usa `:latest`), `docker compose up -d --wait`, smoke de `GET /health/readiness` depois, e guardar o SHA anterior para rollback com um comando. `image prune` com filtro de 24 h pode apagar a imagem do rollback imediato.
4. **SSH por chave** dedicada de deploy (usuário restrito), `known_hosts` fixado como secret, remover `sshpass` e o `git pull` duplicado (workflow e `prod-up.sh`).
5. **Rollback de migration**: não existe. Migration destrutiva exige snapshot antes (`.claude/rules/migrations.md`).
6. **Backup do Postgres**: nada no repo (D13). **Perguntar ao usuário** onde está, com que frequência e se o restore já foi testado. Sem restore testado, não há backup.
7. **Métricas e alertas**: sem pilha pesada. `prom-client` com `/metrics` protegido por Bearer, histograma por requisição, gauge de profundidade de fila e da DLQ, e alerta por sintoma (DLQ crescendo, readiness caindo, 5xx) em algo simples como Uptime Kuma ou Prometheus único. Profundidade da DLQ é o alerta mais barato e mais útil.
8. **Runbook de rotação de segredo** (D22): anel `CURRENT`/`PREVIOUS` para `JWT_SECRET` e `JWT_REFRESH_SECRET`, ordem adicionar, promover, regravar, remover; Stripe e RevenueCat giram com o provedor.
9. **Playbook de bot e varredura**: só depois de levantar o que existe na frente do compose (Cloudflare, Nginx, Caddy). A cadeia de proxy da VPS não foi verificada, e dela depende também a resolução de IP do cliente (D18).

## Scripts que mudam estado

Todo script de operação (backfill, SQL em produção, limpeza) roda em **modo plano por padrão** (`dry` e `apply`), faz backup ou snapshot, valida pré-condição e tem caminho de volta. Fica em `scripts/ops/`. Os `seed-*` do `package.json` são de desenvolvimento e **não** rodam contra produção.

## Imagem Docker

O `Dockerfile` único builda qualquer app (`--build-arg APP_NAME`) e o `migrator`. Stage `test` entre `deps` e `build` é uma alternativa ao job de teste do workflow (o `backoffice-back` do `gestao` faz assim).

## Ambiente local

`docker compose up -d` sobe RabbitMQ e Redis (`docker-compose.yaml`). Para desenvolver o `api-gateway`: `node_modules/.bin/nest start --watch` (se o `pnpm` global falhar). O `.env` local aponta para `marquei-dev`; `WEB_APP_ORIGINS` lista as origens web permitidas pelo CORS e precisa incluir `http://localhost:8099` para o `client-app` web local (sobrescrever só no processo, sem editar o `.env`).
