---
name: stripe-billing-safety
description: Use ao tocar em qualquer código que muda estado financeiro neste backend: Payment, CustomerPlanSubscription, assinatura Stripe do profissional, ponte RevenueCat, upgrade e cancelamento de plano. Impõe idempotência, transição por compare-and-set, persistir antes de chamar o provedor e reconciliação de resultado ambíguo.
---

# Dinheiro e assinatura sem surpresa

Generalizada da skill `credit-topup-safety` do `bureau-ms` (`gestao`) para o que o Marquei tem de financeiro: `Payment`, `CustomerPlanSubscription`, assinatura Stripe do profissional e eventos RevenueCat. Regra completa em `.claude/rules/webhooks-and-payments.md`. Esta área exige revisão `Risco: ALTO` e Codex em `high` (`.claude/rules/workflow.md`).

## Invariantes

1. **Um só caminho de escrita.** Estado financeiro muda por um serviço, dentro de transação. Nenhum controller, handler de fila ou job escreve direto em `Payment` ou `CustomerPlanSubscription`.
2. **Idempotente por `(refType, refId, tipo)`.** Reexecutar o mesmo evento, a mesma fila ou o mesmo retry do app produz o mesmo estado e um único efeito.
3. **Transição por compare-and-set.** `updateMany({ where: { id, status: { in: origensPermitidas } }, data })`, conferir `count === 1`, e gravar linha de histórico (origem, `correlationId`, ator). Tabela de transições em função pura (`canTransition`).
4. **Persistir a intenção antes de chamar o provedor.** Grava `PENDING`, chama o Stripe com `idempotencyKey` estável, atualiza o resultado. Queda entre os dois passos é recuperável.
5. **Resultado ambíguo vira `UNKNOWN`**, nunca sucesso nem falha por suposição (timeout, conexão resetada, 5xx). Um job reconcilia relendo o objeto no provedor.
6. **Estados terminais explícitos** (`PAID`, `CANCELED`, `REFUNDED`...), com tratamento de pagamento tardio (chega depois de cancelado) e duplicado.
7. **Valor em centavos inteiros.** Nada de `parseFloat`, `Number()` solto, `toFixed` ou `Float` para calcular dinheiro.
8. **Não confundir ids.** Nunca `??` entre id do provedor (`stripeSubscriptionId`, id de transação RevenueCat) e id de domínio.
9. **Cliente mobile nunca assume sucesso.** O backend só confirma o que o provedor confirmou; o app mostra sucesso depois da resposta.

## Testes obrigatórios (lista fixa)

- Mesmo evento ou mesma chamada duas vezes: um efeito.
- Concorrência: N requisições simultâneas para a mesma transição, um vencedor.
- Fora de ordem: evento antigo não regride estado novo.
- Pagamento tardio e duplicado.
- Timeout depois de chamar o Stripe: estado `UNKNOWN`, depois reconciliado.
- Falha de publish ou de banco no meio: nenhuma meia-escrita.
- Transição inválida rejeitada (spec por tabela).

## Referências no `gestao` (só leitura)

`bureau-ms/.claude/skills/credit-topup-safety/SKILL.md`, `credits/domain/topup-state.ts`, `credits/infrastructure/topup.repository.ts`, `credit-ledger.service.ts`, `credits.int.spec.ts` (concorrência e idempotência).
