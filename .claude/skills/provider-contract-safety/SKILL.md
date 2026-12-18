---
name: provider-contract-safety
description: Use ao criar ou alterar integração com provedor externo neste backend (Stripe, RevenueCat, Google Calendar, WhatsApp, Mapbox, SMTP): porta, cliente HTTP, mapa de erro, validação de resposta, credencial e testes com fake de provedor. Impõe que contrato diferente do esperado vire erro explícito e que credencial nunca vaze.
---

# Contrato com provedor externo

Generalizada das skills `provider-contract-safety` e `credentials-security` do `bureau-ms` (`gestao`). Regra de arquitetura em `.claude/rules/architecture.md`; segurança em `.claude/rules/security.md`.

## Desenho

1. **Porta pequena por capacidade** (`CalendarEventsPort`, `WhatsAppSenderPort`), não um wrapper que repete o SDK. O use-case depende da porta; o adaptador fala com o provedor.
2. **Resposta validada por schema** (zod ou class-validator) na borda do adaptador. Resposta fora do contrato:
   - leitura: erro `CONTRACT`, não tenta adivinhar;
   - escrita paga ou com efeito colateral: estado `UNKNOWN` e reconciliação (ver `stripe-billing-safety`).
3. **Cliente HTTP que nunca lança**: devolve união `RESPONSE | TRANSPORT`, com timeout duplo (conexão e total), teto de bytes, sem seguir redirect, e **sem retry dentro do cliente**. Retry é decisão da camada acima.
4. **Mapa de erro em tabela** (status, código do provedor, mensagem, `retryable`) com teste table-driven. Classes: `retryable_technical`, `retry_later` (429), `provider_operational_failure` (401 ou config inválida, circuit breaker, não drena a fila), `non_retryable`, `unknown`. Mesma taxonomia do `rabbitmq-queue-contract`.
5. **Escrita não é reenviada às cegas.** Chamada com efeito (cobrar, enviar mensagem, criar evento) leva chave de idempotência do provedor quando existir e só repete depois de reconciliar.
6. **Instabilidade conhecida do provedor** (WhatsApp, Google): chamada por um ponto único com circuit breaker, bulkhead e rate limit de saída (`cockatiel` é a referência do `gestao`; é dependência nova, decidir antes de adicionar).

## Credencial

- Só por variável de ambiente, validada no boot. Nunca em código, log, mensagem de erro ou fixture.
- Tipo `Secret` (ou helper) que serializa como `[REDACTED]` em `toString`, `toJSON` e `inspect`, para não vazar em log estruturado.
- Erro de biblioteca HTTP (axios) carrega a configuração da requisição, inclusive `Authorization`: passar por redação antes de logar.
- Token de usuário do provedor guardado no banco (Google, WhatsApp): conferir se está em claro; se estiver, avaliar cifra com chave em anel versionado (decisão de arquitetura, debater antes).
- Rotação: `.claude/rules/ops-deploy.md`.

## Testes

- **Fake de provedor com falha injetável** (servidor local; `failNext(match, falha)`; timeout, reset, HTML no lugar de JSON, JSON inválido, 5xx, 429, 401). Nunca rede real em teste.
- **Guard de rede no `jest.setup`** que recusa host fora da lista (localhost, rede docker, MinIO).
- Teste table-driven do mapa de erro.
- Fixture de resposta **real observada** (sem dado pessoal) em `docs/provider/<nome>-contrato-observado.md`, atualizada quando o provedor mudar.

## Referências no `gestao` (só leitura)

`bureau-ms/src/shared/provider/consultas-api/{error-map.ts,schemas.ts,provider-invoker.ts,provider-http.client.ts}`, `shared/provider/resilience/resilient-provider-caller.ts`, `shared/credentials/credential-secret.ts`, `shared/logging/redaction.ts`, `test/support/fake-consultas-api.ts`, `docs/provider/contrato-observado.md`.
