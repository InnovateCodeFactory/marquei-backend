---
name: rabbitmq-queue-contract
description: Use ao criar ou modificar qualquer fila/exchange RabbitMQ (producer via RmqService, consumer via @RabbitSubscribe, RPC) entre os apps deste monorepo (api-gateway, messaging, payment, scheduler) — define a convenção obrigatória de DLQ, idempotência e retry.
---

# Contrato de fila RabbitMQ

Este repo já tem `RmqService` (`libs/shared/src/modules/rmq/rmq.service.ts`, `publishToQueue`/`requestFromQueue`) e consumers via `@RabbitSubscribe` (`@golevelup/nestjs-rabbitmq`) espalhados pelos 4 apps, mas **só a fila de lista de espera (`scheduler/.../offer-next-waitlist-entry.use-case.ts`, `RABBIT_DLX_EXCHANGE`) segue este contrato hoje**; as demais não configuram DLQ, idempotência real nem classificação de erro. Isso é dívida técnica real, não teoria. Toda fila **nova** ou **alterada** a partir de agora segue a convenção abaixo (baseada num incidente real de outro projeto do mesmo grupo, migração Uazapi WhatsApp: mensagem perdida silenciosamente por falta exatamente dessas três coisas).

## DLQ obrigatória

- Todo `@RabbitSubscribe` novo/alterado declara `queueOptions: { deadLetterExchange, deadLetterRoutingKey }` — nunca opcional, mesmo que a fila pareça "baixo risco".
- Mensagem que esgota tentativas vai pra `.dlq` correspondente, nunca é descartada silenciamente (o `catch` genérico com `this.logger.error(error)` sem re-throw, já presente em alguns handlers deste repo, **não conta** como tratamento — a mensagem é ack'd e perdida do mesmo jeito).

## Idempotência real

- Usar `messageId` (AMQP nativo) ou um campo `message_id: randomUUID()` explícito no payload/DTO publicado via `RmqService.publishToQueue`.
- **Nunca** usar hash de conteúdo como identidade de negócio: duas mensagens com mesmo conteúdo podem ser intencionalmente distintas (ex.: dois lembretes de agendamento iguais em datas diferentes). A identidade vem de `message_id` ou `eventId` no corpo. Um hash do payload só serve para deduplicar **reentrega do broker** (a mesma entrega tem bytes iguais, TTL de 24 h), nunca para decidir que duas mensagens de negócio são a mesma.

## Classificação de erro obrigatória

Todo handler `@RabbitSubscribe` classifica falha em pelo menos:

- `retryable_technical` (timeout, 5xx do Google Calendar/WhatsApp/Stripe) → retry com backoff exponencial.
- `retry_later` (429/rate-limit) → retry com backoff mais longo.
- `provider_operational_failure` (401/config inválida do provider externo) → não drena a fila nem falha a mensagem repetidamente; loga uma vez e usa circuit-breaker (ex.: chave Redis com TTL).
- `non_retryable` (400/validação) → vai direto pra DLQ.
- `unknown` → nunca fica pendente pra sempre nem é re-tentado silenciosamente infinitas vezes; teto de tentativas explícito.

## IDs

- Nunca usar `??` pra decidir entre ID interno de um provider externo (Stripe, RevenueCat, Google Calendar, WhatsApp) e ID de domínio (ex.: `stripeSubscriptionId` vs `planId`, `googleEventId` vs `appointmentId`). Mapear explicitamente os dois campos.

## Publicação (producer)

`RmqService.publishToQueue` hoje engole erro de publish com `console.error` e segue em frente — quem chama não sabe se a mensagem realmente saiu. Ao tocar num producer, não assumir que "publicou" significa "chegou"; se a ação subsequente depende da mensagem ter sido entregue, tratar a falha de publish explicitamente no call site, não confiar no service engolir silenciosamente.

## Como declarar (consumer)

- `queueOptions: { durable: true, deadLetterExchange: '', deadLetterRoutingKey: '<fila>.dlq' }` e `errorHandler: defaultNackErrorHandler` (nack sem requeue). Com isso, **relançar o erro** manda a mensagem para a DLQ.
- **`catch` que engole o erro é proibido**: relance ou envie para `<fila>.retry`. Argumentos de fila (DLX, TTL) **não mudam depois de declarados**: aplicar DLQ a fila existente exige fila nova e drenar a antiga.
- `prefetchCount: 1` por padrão do canal e ACK só depois de gravar a transação.

## Idempotência em dois estados (consumer que envia e-mail, push ou WhatsApp, ou trata evento Stripe)

`begin` faz `SET NX` com valor `inflight` e TTL curto (lease): resultados `acquired`, `in_progress` ou `sent`. `settle` grava `sent` por 24 h depois de entregar. `release` apaga a chave em falha. Quem encontra `in_progress` adia (vai para `.retry`) e **nunca dá ack**, porque o dono pode ter morrido no meio. Só `sent` descarta. Um "claim" simples marcaria como feito algo que nunca foi enviado. Referência no `gestao`: `libs/shared/src/services/rabbit-idempotency.service.ts` e `send-trial-notice-email.use-case.ts`.

## Retry com TTL e DLQ

Fila `<fila>.retry` **sem consumidor**, com DLX de volta à fila principal, e `<fila>.dlq` terminal. A decisão de destino fica num lugar só: `unknown` marca e loga sem reenviar, `non_retryable` vai para `.dlq`, os demais publicam em `.retry` com `expiration` (backoff exponencial com jitter, valores de env, teto de tentativas no header `x-attempt`). Alertar pela profundidade da DLQ. Referência: `messaging/.../whatsapp-retry.service.ts` e `compute-backoff.ts` no `gestao`.

## Outbox para evento que não pode se perder (pagamento, lembrete)

Evento gravado na **mesma transação** do dado, publicado por job com `FOR UPDATE SKIP LOCKED` e confirmação do broker, marcado só depois; o consumidor reclama `eventId` numa inbox com `unique`. Referência: `nf-ms/.../outbox.publisher.ts`.

## Webhook de entrada

Autenticação antes de publicar, dedupe pelo id do evento do provedor e resposta 5xx quando o publish falha. Skill `webhook-inbound-safety`.
