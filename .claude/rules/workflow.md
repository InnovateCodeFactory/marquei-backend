# Fluxo de trabalho do backend do Marquei

Vale para toda tarefa neste repo. É o mesmo desenho do fluxo do `gestao` e do `client-app`, sem o `agent-engine` (esse motor é só do workspace `studiopay`; **não registrar o Marquei nele**). A revisão independente é a global em `~/.claude/review/REVIEW_FLOW.md`.

Este backend serve `app` (profissional) e `client-app` (cliente final) ao mesmo tempo, em produção, com pagamento real. Regressão de API quebra os dois apps juntos.

## 1. Escopo e contexto

1. Confirmar o que a mudança toca: módulo `professional/` ou `client/` do `api-gateway`, `messaging`, `payment`, `scheduler` ou `libs/shared`. Código de `professional/` nunca importa de `client/` e vice-versa; o que é comum sobe para `libs/shared`.
2. Mudança que altera resposta ou request de endpoint existente **não se faz no endpoint**: vira rota nova versionada (ver `.claude/rules/architecture.md`, seção "Contrato de API"), porque os dois apps em produção consomem o contrato atual.
3. Explorar com `codegraph` (`codegraph_explore`) antes de `grep`, `find` ou `glob`. Este repo ainda **não tem `.codegraph/`**: não criar sozinho, pedir ao usuário para rodar `codegraph init`. Até lá, Grep/Read pontuais. `ccc`, `graphify` e `cocoindex` estão aposentados (decisão do usuário, 2026-11-29); a pasta `.cocoindex_code/` é resíduo.
4. Carregar a skill da tabela do `CLAUDE.md` **antes** de começar o tipo de trabalho, sem esperar pedido.
5. Dúvida de API de lib (NestJS, Prisma, Stripe, golevelup/rabbitmq): documentação versionada via `find-docs`, nunca memória.

## 2. Plano

- Decisão de arquitetura, desenho de feature, ou mudança em dinheiro, auth, webhook, fila, migration ou concorrência de agenda é debatida com o Codex (`codex:codex-rescue`) até consenso, antes de implementar. Sem tokens no Codex, vale o fallback do `REVIEW_FLOW.md` (agente Claude `general-purpose`, opus), dito no resumo final.
- Correção pequena e local não precisa de debate.
- Refatoração não se mistura com mudança de comportamento no mesmo commit.

## 3. Implementação

- Mudança cirúrgica, o menor número de arquivos. Controller fino, DTO com `class-validator`, regra de negócio no use-case.
- Feature nova leva spec junto (ver `.claude/rules/testing-quality.md`).
- Contrato conferido nos **dois** apps consumidores (`app/` e `client-app/`) antes de mexer em resposta existente.

## 4. Gates locais (só o que foi afetado)

```bash
npx tsc --noEmit -p tsconfig.json     # depois de mudança estrutural
npx jest <caminho>                    # teste focado no módulo tocado, nunca a suíte inteira por reflexo
npx prettier --check <arquivos>       # formatação dos arquivos tocados
```

Se o `pnpm` global falhar nesta máquina (`Cannot find module .../pnpm.mjs`), chamar a ferramenta direto de `node_modules/.bin/` (`nest`, `prisma`, `jest`, `tsc`). Hoje `package.json` **não tem** script `test`, e `pnpm lint` está quebrado (ver `.claude/rules/known-debt.md`).

## 5. Revisão independente (obrigatória)

Todo diff de código passa em paralelo por `compact-reviewer` e `codex-reviewer`, antes de concluir e antes de commitar. Ficam de fora só documentação e comentário. Brief e modelo em `~/.claude/review/REVIEW_FLOW.md`.

- Esforço `high` do Codex e `Risco: ALTO` no brief para: dinheiro (Stripe, `Payment`, `CustomerPlanSubscription`), auth e sessão, webhook, fila RabbitMQ, migration, concorrência de agenda (`create-appointment`), qualquer coisa de recorrência e lista de espera.
- Riscos para listar no brief: webhook sem autenticação ou sem dedupe, publish engolido, handler que dá ack após erro, mudança de contrato visível ao `app` ou `client-app`, vazamento entre `businessId`/`customerId`, migration não idempotente, log com PII.
- Achado é conferido no código e corrigido; descartado leva justificativa. Rodadas seguintes só no delta.

## 6. Banco, ambiente e produção

- O `.env` local aponta para o banco `marquei-dev`, que fica **no mesmo servidor da VPS de produção**. Antes de qualquer comando que escreve (migrate, seed, script), confirmar `DATABASE_URL` sem imprimir o valor.
- Subir localmente só o `api-gateway` (mais RabbitMQ e Redis do `docker-compose.yaml`). `messaging`, `payment` e `scheduler` consomem filas e chamam WhatsApp, e-mail e Stripe: não subir contra `marquei-dev` sem decidir antes o que eles podem tocar.
- Nunca rodar sem confirmação explícita do usuário, a cada vez: `prisma db push`, `prisma migrate deploy`, `pnpm deploy-prod`, push ou merge em `main`, `eas build`/`eas submit` (apps móveis), qualquer comando que mude recurso na VPS.
- Leitura de produção é permitida; credenciais ficam no Obsidian Vault e nunca vão para arquivo versionado, memória nem resposta.

## 7. Commit e entrega

- Commit e push só quando o usuário pedir. Branch de trabalho: `develop`; `main` é produção.
- Mensagem no padrão do histórico (`feat(escopo): ...`, `fix(escopo): ...`). Sem linha de co-autor do Claude (regra global do usuário).
- Resumo final diz, nesta ordem: o que mudou, gates rodados, review (rodou, o que achou, o que foi corrigido, o que foi descartado e por quê) e o que **não** foi verificado (runtime, banco, fila, app móvel).
