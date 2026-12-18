# Webhooks e dinheiro (Stripe, RevenueCat)

Padrões trazidos do `gestao` (`bureau-ms`, `nf-ms`, `banking`) e generalizados para a assinatura Stripe do profissional, `Payment`, `CustomerPlanSubscription` e a ponte RevenueCat. Skills de apoio: `webhook-inbound-safety`, `stripe-billing-safety`, `provider-contract-safety`. Agente revisor: `security-reviewer`.

**Estado real (2026-12-17):** o webhook do RevenueCat autentica por guard (em `develop`, aguardando deploy, D1) e o do Stripe está desativado (D2). Detalhes em `.claude/rules/known-debt.md`. Esta regra descreve o que deve valer ao tocar essa área; mexer em autenticação de webhook muda o comportamento em produção e pede conferência do painel do provedor antes do deploy.

## Webhook de entrada

1. **Autenticar antes de qualquer efeito.** Stripe: `stripe.webhooks.constructEventAsync(rawBody, signature, STRIPE_WEBHOOK_SECRET)` sobre o **corpo cru**, com tolerância de timestamp. RevenueCat: `Authorization: Bearer` comparado com `REVENUE_CAT_BEARER_TOKEN` por `crypto.timingSafeEqual`. Guard com `return true` antes da checagem é bug, não "temporário".
2. **O corpo cru precisa chegar intacto.** Nenhum parser JSON antes da verificação; guardar `rawBody` como `Buffer`.
3. **Webhook é gatilho, não fonte de verdade.** Quando valor ou estado financeiro importa, reler o objeto no provedor (Stripe API) e liquidar por caminho idempotente; não confiar só no corpo recebido.
4. **Dedupe por id do evento.** Id do evento Stripe e do evento RevenueCat entram numa tabela de inbox com `unique` (ou `SET NX` com lease no Redis). Marca-se **depois** do processamento bem-sucedido; falha devolve a chave.
5. **Persistir ou enfileirar antes do 2xx.** Se o publish falhar, responder 5xx para o provedor reenviar. `RmqService.publishToQueue` hoje engole o erro (`console.error`), então webhook novo usa uma variante que lança (ver `rabbitmq-queue-contract`).
6. **Fora de ordem não regride estado.** `customer.subscription.updated` antigo não sobrescreve um mais novo: comparar `created` do evento e usar rank de status. Pagamento tardio ou duplicado é caso previsto, com teste.
7. **`@IsPublic` junto de `@SkipThrottle` num webhook só com autenticação forte e limite próprio para requisições rejeitadas** (amostrar rejeitadas por IP/minuto, não gravar corpo de requisição não autêntica).
8. **Log**: id do evento, tipo e resultado. Nunca payload bruto com dado de pagamento.
9. **Recuperação**: evento preso (recebido e não liquidado) tem job de varredura, não depende de reenvio manual do provedor.

## Dinheiro e assinatura

1. Mudança de estado de `Payment`, `CustomerPlanSubscription` e da assinatura do profissional passa por **um** serviço, dentro de transação, idempotente por `(refType, refId, tipo)`.
2. Transição por **compare-and-set**: `updateMany` com `where: { status: { in: origensPermitidas } }`, e linha de histórico com origem e `correlationId`. Tabela de transições e `canTransition` em função pura, com spec por tabela.
3. **Persistir a intenção antes de chamar o provedor.** Resultado ambíguo (timeout, conexão resetada) vira estado `UNKNOWN` e é reconciliado, nunca "falhou" nem "deu certo" por suposição.
4. Estados terminais explícitos. Chamada de escrita ao Stripe leva `idempotencyKey` e não é reenviada dentro do cliente HTTP.
5. Valor em **centavos inteiros**. Em módulo monetário, nada de `parseFloat`, `Number()` solto nem `toFixed` para calcular (ver D14 em `known-debt.md` sobre campos `Float` do schema).
6. Nunca `??` para escolher entre id do provedor (`stripeSubscriptionId`, id de transação RevenueCat) e id de domínio (`planId`, `subscriptionId`). Mapear os dois campos explicitamente.
7. Nunca otimismo de sucesso no app antes da confirmação do servidor; o backend só confirma o que o provedor confirmou.

## Testes obrigatórios para esta área

Duplicado (mesmo evento duas vezes, um efeito), fora de ordem, tardio, concorrente (N requisições, 1 vencedor), timeout ambíguo, assinatura inválida, timestamp velho, publish falho (5xx). Fake de provedor com falha injetável, nunca rede real (ver `.claude/rules/testing-quality.md`).
