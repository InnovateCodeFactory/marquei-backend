---
name: webhook-inbound-safety
description: Use ao criar, alterar ou revisar qualquer endpoint que recebe webhook de fora (Stripe, RevenueCat, e futuros provedores) neste backend, ou o consumer que processa o evento. Impõe autenticação antes de efeito, dedupe por id de evento, ack só depois de persistir e proteção contra evento fora de ordem.
---

# Webhook de entrada seguro

Regra completa e estado real em `.claude/rules/webhooks-and-payments.md`. Hoje (2026-12-17) o RevenueCat autentica por `RevenueCatWebhookGuard` (em `develop`, aguardando deploy, D1) e o Stripe está desativado (D2); ver `.claude/rules/known-debt.md`. Esta skill é o checklist para tocar essa área sem piorar e para corrigir com segurança.

## Checklist de implementação

1. **Autenticação antes de qualquer efeito.**
   - Stripe: `stripe.webhooks.constructEventAsync(rawBody, signature, STRIPE_WEBHOOK_SECRET)`, com tolerância de timestamp. O corpo é o `Buffer` cru; nenhum parser JSON antes.
   - RevenueCat: `Authorization: Bearer` contra `REVENUE_CAT_BEARER_TOKEN` com `crypto.timingSafeEqual` (comparar `Buffer` de mesmo tamanho; tamanho diferente já é rejeição).
   - Guard nunca tem retorno antecipado antes da checagem. Procurar `return true` em qualquer guard tocado.
2. **Validar o shape** do evento (id, tipo, objeto) antes de usar. Tipo desconhecido: responder 2xx e registrar, sem efeito.
3. **Dedupe por id do evento.** Tabela de inbox com `unique` no id do evento (ou `SET NX` com lease no Redis). Checar antes, marcar depois do processamento com sucesso, devolver a chave em falha. Reenvio do provedor jamais gera segundo efeito.
4. **Persistir ou enfileirar antes do 2xx.** Falha de publish responde 5xx (o provedor reenvia). `RmqService.publishToQueue` engole erro; usar variante que lança (ver `rabbitmq-queue-contract`).
5. **Webhook é gatilho, não fonte de verdade.** Quando valor ou estado importa, reler o objeto no provedor e liquidar por caminho idempotente (ver `stripe-billing-safety`).
6. **Fora de ordem.** Comparar `created`/versão do evento e não regredir estado (rank de status). Pagamento tardio e duplicado são casos previstos.
7. **Limite e abuso.** `@IsPublic` + `@SkipThrottle` só com autenticação forte. Requisição rejeitada tem limite por IP/minuto e é amostrada; corpo de requisição não autêntica não é gravado.
8. **Log**: id do evento, tipo, resultado. Nunca o payload bruto.
9. **Recuperação.** Job que varre evento recebido e não liquidado (presos por falha entre receber e processar).

## Testes mínimos (fake de provedor, sem rede real)

Assinatura válida e inválida, timestamp velho, corpo adulterado, mesmo evento duas vezes (um efeito), evento fora de ordem, evento tardio, publish falho (5xx), tipo desconhecido (2xx sem efeito), concorrência do mesmo id (um vencedor).

## Referências no `gestao` (só leitura, reescrever no padrão deste repo)

`bureau-ms/src/shared/auth/provider-webhook.guard.ts`, `bureau-ms/src/modules/credits/application/payment-paid-webhook.handler.ts`, `nf-ms/src/modules/webhooks/webhook-ingest.service.ts`, `signature.ts`, `event-recover.job.ts`, `nfse-state-machine.ts`.
