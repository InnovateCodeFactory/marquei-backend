# Arquitetura e padrões de código

Complementa `AGENTS.md` (Clean Architecture) e a skill `marquei-backend`. Padrões trazidos do `gestao`; cada um aponta o arquivo de origem para consulta (só leitura, nunca copiar o arquivo: reescrever no padrão deste repo).

## Contrato de API (regra mais importante para quem mexe em rota)

Os apps `app` (profissional) e `client-app` (cliente final) estão em produção e **nem todo usuário atualiza o app ao mesmo tempo**. Portanto:

1. **Nunca mudar o corpo de resposta nem o request de um endpoint existente.** Campo novo opcional na resposta é aceitável; remover, renomear ou mudar tipo não é.
2. Mudança de contrato vira **rota nova**, no mesmo controller do módulo (`client/` ou `professional/`), com DTO e use-case próprios. A rota antiga continua intacta até os dois apps pararem de usá-la, e só então é removida, em release posterior.
3. Convenção de nome: sufixo claro na rota (por exemplo `POST /business/home-feed`) ou prefixo de versão quando houver mais de uma geração. Registrar a rota nova e o plano de desativação da antiga no PR.
4. App novo que depende de rota que ainda não está no ar precisa de **fallback** para a rota antiga (o deploy do backend e o do app não são atômicos).
5. Conferir os consumidores reais nos dois apps antes de decidir que uma rota "não é usada".

## Camadas e portas (código novo)

Regra de `AGENTS.md`: use-case não depende de ORM. Hoje 177 de 202 use-cases injetam `PrismaService` direto (D20). **A regra de portas vale para código novo e para use-case que for reescrito, sem refatoração em massa.**

- A porta é uma `abstract class` (`RequestLogsPurger`), o adaptador Prisma a implementa, o módulo liga com `{ provide: Porta, useClass: AdaptadorPrisma }`.
- O use-case orquestra e recebe `now` e `batchSize` por parâmetro (testável sem relógio).
- Fakes em memória em `modules/<x>/testing/*.fakes.ts`.
- Referência no `gestao`: `modules/request-logs-retention/` (módulo, porta, adaptador, use-case e job `@Cron`).

## Máquina de estados

Entidade com ciclo de vida (`Appointment`, `CustomerPlanSubscription`, `Payment`): tabela de transições e `canTransition` em função pura, transição por compare-and-set (`updateMany where status in origens`) e linha de histórico com origem e `correlationId`. Referência: `bureau-ms/src/modules/credits/domain/topup-state.ts` e `infrastructure/topup.repository.ts`.

## Idempotência

- **HTTP de criação** (agendamento, compra de plano, checkout), onde toque duplo e retry de rede acontecem: cabeçalho `Idempotency-Key`, chave por escopo `(negócio ou cliente, recurso, chave)`, hash canônico do corpo, mesma chave e corpo diferente = 409, em andamento = 409, replay devolve o resultado guardado, purga em 24 h. Referência: `courses/.../idempotency.service.ts`, `nf-ms/.../idempotent-create.ts`. Mudança de contrato dos apps: só com o app enviando a chave, então depende de rota nova.
- **Consumer de fila**: duas etapas, `begin` (`SET NX` com lease), `settle` (`sent`, janela de 24 h) e `release` (falha devolve a chave). Quem encontra `inflight` adia e nunca dá ack, porque o dono pode ter morrido. Referência: `backend/libs/shared/src/services/rabbit-idempotency.service.ts`.
- **Evento de provedor**: inbox com `unique` no id do evento.

## Fila, outbox e retry

Receita completa em `.claude/skills/rabbitmq-queue-contract/SKILL.md`. Em resumo: DLQ em toda fila, retry por fila `.retry` com TTL, classificação de erro num lugar só, ACK depois da transação, e, para evento que não pode se perder (pagamento, lembrete), **outbox transacional** (evento gravado na mesma transação do dado, publicado por job com `FOR UPDATE SKIP LOCKED` e confirmação do broker). Referência: `nf-ms/src/modules/messaging/outbox.publisher.ts`, `packages/studio-events/src/outbox.service.ts`.

## Job e executor

Job que reivindica linhas usa `UPDATE ... WHERE id IN (SELECT ... FOR UPDATE SKIP LOCKED)` com lease que expira, para várias réplicas não duplicarem. Purga em lotes, com teto por execução e idempotente (modelo de retenção da tabela `Logs`, D16). Referência: `nf-ms/.../attempt.repository.ts`.

## Provedor externo (Stripe, RevenueCat, Google Calendar, WhatsApp, Mapbox)

Skill `provider-contract-safety`. Em resumo: porta pequena por capacidade, resposta validada por schema, divergência de contrato tratada como erro explícito, mapa de erro em tabela com teste table-driven, escrita paga sem retry no cliente HTTP, cliente HTTP que **nunca lança** (devolve união resposta ou transporte, com timeout, teto de bytes e sem redirect), e chamada por um ponto único com circuit breaker, bulkhead e rate limit de saída quando o provedor for instável (`cockatiel`, referência `courses/.../resilient-provider-caller.ts`; dependência nova, decidir antes).

## Erro e bootstrap HTTP

- Filtro global de exceção: 5xx sanitizado (nunca texto de Prisma), banco indisponível 503 com `Retry-After`, 403 com `code` estável. Regex de padrão sem a flag `g` (o `lastIndex` persistente faz a segunda mensagem igual vazar). **Não alterar o corpo dos 4xx existentes.**
- Bootstrap padronizado (`helmet`, `ValidationPipe`, limite explícito de corpo, `enableShutdownHooks`). Referência: `backoffice-back/src/shared/http/build-app.ts`.
- `correlationId`: middleware com `AsyncLocalStorage`, aceita `x-correlation-id` só se casar `^[A-Za-z0-9._:-]{1,128}$`, devolve no header, o logger injeta e o producer AMQP repassa.
- Cliente de config: schema de env que falha no boot com a lista de campos inválidos (`superRefine` para regra cruzada).

## Flags e auditoria

- Kill switch no banco (`PlatformFlag`, cache Redis de 10 s, ausente = desligado) permite ligar Planos e Lista de espera por ambiente sem deploy. Exige migration (aprovação). Referência: `backend/libs/shared/src/services/flags.service.ts`.
- Audit log append-only de ação administrativa (`InnovateConnect`) e de mudança de assinatura: `record()` nunca lança, ator, ação, recurso, metadata redigida. Exige migration.

## O que não adotar

Better Auth, JWKS/RS256, RBAC de superadmin, pacotes privados `@studio-pay/*`, `discount-engine`, catálogo de comunicações, envelope de evento de 12 campos, tudo de Kubernetes, Kong e Rancher, e todo o domínio Studio Pay (banco digital, Pix, fiscal, bureau, cursos, multiproduto). O Marquei tem 4 apps na mesma base de código e um segredo compartilhado; tecnologia pensada para dezenas de microsserviços independentes custa mais do que entrega aqui.
