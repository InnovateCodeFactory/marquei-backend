# Migrations e schema Prisma

Complementa a skill `prisma-schema-safety` e a seção "Banco de dados" do `CLAUDE.md`. O padrão vem do `sso`, `nf-ms`, `banking` e `bureau-ms` do `gestao`, que aprenderam estas regras com incidente real.

O Marquei tem mais de 100 migrations e o deploy roda `prisma migrate deploy` sozinho antes de subir os containers (`migrator`). Uma migration ruim em produção não se desfaz.

## Antes de criar

1. `git diff prisma/schema.prisma` limpo. Nunca `prisma format` no arquivo inteiro (ver a skill).
2. `prisma migrate status` contra `marquei-dev` limpo: nenhuma migration pendente nem travada.
3. Nome `YYYYMMDDHHMMSS_snake_case`.

## Escrever a migration

- **Revisar o SQL gerado** antes de commitar. O que o Prisma gera não é idempotente.
- SQL idempotente onde der: `IF NOT EXISTS`, `IF EXISTS`, `DO $$ ... EXCEPTION WHEN duplicate_object ...`. Se o deploy falhar no meio e for reexecutado, não pode quebrar de novo.
- **Nunca editar migration que já foi aplicada** em qualquer ambiente. Correção vira migration nova.
- Nunca duas migrations para o mesmo `DROP`.
- **Expand e contract**: não renomear nem remover coluna na mesma versão em que o código ainda a lê. Primeiro adicionar e migrar o código, depois remover em release posterior. Os dois apps móveis e o backend não sobem juntos.
- Backfill de dados **em script próprio**, idempotente por `upsert`, nunca dentro do SQL da migration (modelo no `gestao`: `backend/prisma/migrations-data/backfill-notification-preferences.ts`).
- Migration destrutiva (`DROP`, `ALTER ... TYPE`, `DELETE` em massa): snapshot do dado afetado antes e confirmação explícita do usuário. Modelos financeiros e operacionais (`Appointment`, `AppointmentEvent`, `RecurringAppointmentSeries`, `CustomerPlanSubscription`, `Payment`) pedem atenção extra a concorrência.
- Constraint de concorrência (unique, exclusion) é parte do contrato: não remover para "destravar" um teste.

## Aplicar

- **Nunca** `prisma db push` (o script `db:push` existe no `package.json`, mas o repo usa migrations), `prisma migrate deploy` nem `prisma migrate reset` sem confirmação explícita do usuário, e só depois de confirmar `DATABASE_URL`.
- Em `develop`, o banco `marquei-dev` faz o papel de homologação: `migrate status` limpo antes de qualquer merge em `main`.
- O deploy em `main` aplica sozinho; por isso o merge só acontece com `migrate status` verde em `marquei-dev`.

## Migration travada (erro P3009 ou `finished_at` nulo)

1. `prisma migrate status` e consulta de leitura em `_prisma_migrations` (`finished_at IS NULL`, `logs`).
2. Entender se a migration aplicou parcialmente. Corrigir o estado do banco à mão **com autorização do usuário**, nunca apagando linha de `_prisma_migrations` sem saber o que ela fez.
3. Marcar como resolvida (`prisma migrate resolve --applied` ou `--rolled-back`) só depois de o banco estar no estado que a migration descreve.
4. Reexecutar `migrate deploy` em `marquei-dev` primeiro.

Leitura de banco sem `psql` local: `docker run --rm -e PGOPTIONS='-c default_transaction_read_only=on' postgres:16 psql "<url>"`, com a URL vinda do Vault (`CLAUDE.local.md`), nunca colada em arquivo.

## Checagens que o CI de PR deve ter (hoje não existem, ver D4 e D12)

`prisma migrate deploy` num Postgres descartável e `prisma migrate diff --exit-code` (schema versus migrations) para detectar drift.
