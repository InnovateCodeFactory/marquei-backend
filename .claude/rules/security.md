# Segurança do backend

Complementa `AGENTS.md` (seção Segurança) e o agente `security-reviewer`. O que vale ao escrever ou revisar código novo; as falhas que já existem e ainda não foram corrigidas estão em `.claude/rules/known-debt.md`.

O backend guarda PII de clientes finais e profissionais (nome, telefone, e-mail, localização, endereço) e opera pagamento real. Trata tudo como produção-first.

## Autenticação e autorização

- O `AuthGuard` global é default-deny. Rota pública precisa de `@IsPublic()` **com motivo**, e entra numa lista fechada coberta por teste (ver `testing-quality.md`). Rota pública que dispara envio (OTP, reset de senha, e-mail) tem teto por IP **e** por destinatário.
- **Guard nunca tem `return true` antes da checagem.** Em qualquer guard tocado no diff, ler o corpo inteiro e procurar retorno antecipado.
- **IDOR**: não há guard declarativo de ownership. Toda rota que lê ou edita recurso por id confirma, dentro do use-case, que ele pertence ao `businessId` (profissional) ou `customerId` (cliente) do `@CurrentUser()`. Nunca confiar só no id da URL.
- Token JWT: validar assinatura, expiração, `aud` e `iss`, e fixar o algoritmo. Segredo do refresh é diferente do segredo do access, sem default e sem aceitar vazio (hoje não é assim, D9 e D10).
- Token na query string (`?token=`) só em handler `@Sse`, onde o cabeçalho não existe.
- Rotação de refresh: token reapresentado depois de rotacionado revoga a família inteira.

## Rate limit

- `ttl` do `@nestjs/throttler` v6 é em **milissegundos**. Conferir a unidade em qualquer configuração nova (D3).
- Limite próprio para login, OTP, reset de senha, reenvio de código e webhook rejeitado, por IP e por identificador (hash do e-mail ou telefone na chave, nunca o valor).
- IP do cliente: não confiar em `X-Client-IP`, `True-Client-IP` nem `X-Real-IP` forjáveis; usar só o cabeçalho da cadeia de proxy real da VPS (que ainda precisa ser levantada, D18). Contador em Redis, atômico, nunca em memória de processo quando há mais de uma réplica.

## Log e PII

- Nunca logar token, senha, segredo, `Authorization`, payload bruto de webhook com dado de pagamento, CPF/CNPJ, endereço completo nem corpo de requisição de cliente.
- Redação por chave normalizada (minúsculas, sem `_` nem `-`), em profundidade limitada, com lista que cresce a cada dado novo e spec que a trava. Texto livre de erro e stack também passam por redação (stack de erro do axios carrega o header de autorização).
- A tabela `Logs` precisa de política de retenção; corpo e resposta de toda requisição ali são PII acumulada (D16).
- Erro devolvido ao cliente nunca traz texto do Prisma, SQL nem stack. 5xx é sanitizado; banco indisponível vira 503 com `Retry-After`. Formato de 4xx existente **não muda** (os dois apps dependem dele).

## Segredos e ambiente

- Segredo só por variável de ambiente, validado no boot com tamanho mínimo, sem `.allow('')` e sem valor padrão no código. Produção que não tiver a variável falha no boot, não sobe com default.
- O `.env` local pode apontar para produção (`CLAUDE.md`). Chave `sk_live_` fora de produção e `DATABASE_URL` de produção fora de `NODE_ENV=production` devem ser recusadas pelo schema de env (a implementar, D11).
- Nunca commitar segredo novo. O `client_secret_*.json` do Google na raiz do repo é herança, não padrão.
- Rotação sem derrubar sessão: anel `CURRENT`/`PREVIOUS` para segredo de assinatura (aceita os dois na verificação, assina só com o atual), depois remover o anterior. Runbook ainda por escrever (D22).

## Entrada e saída

- Todo endpoint novo: DTO com `class-validator`, `whitelist`, tipos explícitos. Listagem sempre paginada, com teto de `limit`.
- Upload com tipo, tamanho e quantidade limitados e cota por negócio.
- SSE com teto de conexões por usuário, por negócio e por réplica.
- `helmet` no bootstrap dos apps HTTP (D6).

## Rota que muda dinheiro, agenda ou sessão

Revisão com `Risco: ALTO` e esforço `high` do Codex (ver `workflow.md`). Webhook: `.claude/rules/webhooks-and-payments.md`.
