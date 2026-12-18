#!/usr/bin/env bash
# Deploy na VPS por SSH, tolerante a falha de rede e com diagnostico claro.
#
# Falhas separadas em tres classes, porque cada uma pede uma reacao diferente:
#   rede     (ssh sai com 255: timeout, conexao recusada ou derrubada)  -> repete com espera
#   senha    (sshpass sai com 5)                                        -> falha na hora, sem repetir
#                                                                          (repetir com senha errada bloqueia o IP)
#   remoto   (o comando rodou e saiu com erro)                          -> falha, nunca repete
# O deploy remoto so e repetido quando a CONEXAO caiu (255). `run/prod-up.sh` e idempotente
# (`migrate deploy`, `compose pull`, `compose up -d`), entao repetir e seguro.
#
# Entrada (env): SSHPASS, VPS_USER, VPS_HOST, SERVICES, RUN_MIGRATE, MIGRATOR_TAG.
# Opcionais: SSH_ATTEMPTS (6), SSH_RETRY_DELAY (20, em segundos, cresce a cada tentativa),
#            VERIFY_ATTEMPTS (9), VERIFY_DELAY (10), STABLE_CHECKS (3), REMOTE_DIR, LOCK_WAIT (900).
set -euo pipefail

: "${SSHPASS:?Secret VPS_PASSWORD ausente ou vazio.}"
: "${VPS_USER:?Secret VPS_USER ausente ou vazio.}"
: "${VPS_HOST:?Secret VPS_HOST ausente ou vazio.}"

SERVICES="${SERVICES:-api-gateway messaging payment scheduler}"
RUN_MIGRATE="${RUN_MIGRATE:-true}"
MIGRATOR_TAG="${MIGRATOR_TAG:-latest}"
REMOTE_DIR="${REMOTE_DIR:-/var/www/marquei/backend}"
SSH_ATTEMPTS="${SSH_ATTEMPTS:-6}"
SSH_RETRY_DELAY="${SSH_RETRY_DELAY:-20}"
VERIFY_ATTEMPTS="${VERIFY_ATTEMPTS:-9}"
VERIFY_DELAY="${VERIFY_DELAY:-10}"
STABLE_CHECKS="${STABLE_CHECKS:-3}"
LOCK_WAIT="${LOCK_WAIT:-900}"

# Os tres valores abaixo entram num comando remoto: so aceita o formato esperado.
[[ "$SERVICES" =~ ^[a-z0-9\ -]*$ ]] || { echo "::error::SERVICES invalido."; exit 64; }
[[ "$RUN_MIGRATE" =~ ^(true|false)$ ]] || { echo "::error::RUN_MIGRATE invalido."; exit 64; }
[[ "$MIGRATOR_TAG" =~ ^[A-Za-z0-9._-]+$ ]] || { echo "::error::MIGRATOR_TAG invalido."; exit 64; }

SSH_OPTS=(
  -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR
  -o ConnectTimeout=20 -o ConnectionAttempts=1
  -o ServerAliveInterval=15 -o ServerAliveCountMax=6
  -o PreferredAuthentications=password -o PubkeyAuthentication=no -o NumberOfPasswordPrompts=1
)

vps() { sshpass -e ssh "${SSH_OPTS[@]}" "$VPS_USER@$VPS_HOST" "$@"; }

# vps_retry <descricao> <comando remoto...>: repete so quando a conexao falha (255).
vps_retry() {
  local what="$1"; shift
  local attempt=1 code=0
  while :; do
    code=0
    vps "$@" || code=$?
    case "$code" in
      0) return 0 ;;
      5) echo "::error::A VPS recusou a senha (secret VPS_PASSWORD). Atualize o secret; nao repito para nao bloquear o IP."; return 5 ;;
      255)
        if [ "$attempt" -ge "$SSH_ATTEMPTS" ]; then
          echo "::error::VPS inalcancavel apos ${SSH_ATTEMPTS} tentativas ($what). Confira rede, firewall e fail2ban na VPS."
          return 255
        fi
        local wait=$((SSH_RETRY_DELAY * attempt))
        echo "::warning::$what: falha de conexao (tentativa ${attempt}/${SSH_ATTEMPTS}). Nova tentativa em ${wait}s."
        sleep "$wait"
        attempt=$((attempt + 1))
        ;;
      *) echo "::error::$what falhou no servidor (codigo $code)."; return "$code" ;;
    esac
  done
}

echo ">> 1/3 preflight: a VPS responde por SSH?"
vps_retry "preflight" true
echo "   ok"

echo ">> 2/3 deploy (${SERVICES}; migrate=${RUN_MIGRATE}; migrator=${MIGRATOR_TAG})"
# flock: um deploy por vez no servidor, mesmo se alguem rodar `prod-up.sh` a mao ao mesmo tempo.
# O comando remoto termina com `rc` normalizado: os codigos 5 e 255 sao do sshpass e do ssh, entao um script remoto
# que saia com eles viraria "senha recusada" ou "rede" por engano.
vps_retry "deploy" "{ cd '$REMOTE_DIR' && git pull --ff-only && SERVICES='$SERVICES' RUN_MIGRATE='$RUN_MIGRATE' MIGRATOR_TAG='$MIGRATOR_TAG' flock -w '$LOCK_WAIT' /tmp/marquei-backend-deploy.lock bash run/prod-up.sh; }; rc=\$?; if [ \"\$rc\" -eq 5 ] || [ \"\$rc\" -eq 255 ]; then rc=1; fi; exit \"\$rc\""

echo ">> 3/3 verificacao: os containers subiram e ficaram de pe?"
read -r -d '' verify_cmd <<'REMOTE' || true
bad=0
for svc in $SERVICES; do
  state=$(docker inspect -f '{{.State.Status}} restarting={{.State.Restarting}}' "$svc" 2>/dev/null || echo "ausente")
  if [ "$state" = "running restarting=false" ]; then
    echo "   $svc: ok"
  else
    echo "   $svc: $state"
    bad=1
  fi
done
exit $bad
REMOTE
# Um container que cai segundos depois de subir (env faltando, migration incompativel) passa por "running" num
# instante e volta a reiniciar: so vale o deploy se STABLE_CHECKS checagens SEGUIDAS, com VERIFY_DELAY entre elas,
# mostram todos de pe e sem reinicio.
attempt=1
stable=0
while :; do
  code=0
  vps "SERVICES='$SERVICES'; $verify_cmd" || code=$?
  if [ "$code" -eq 5 ]; then
    # Senha recusada: nao repete nem busca logs por SSH (repetir com senha errada bloqueia o IP).
    echo "::error::A VPS recusou a senha (secret VPS_PASSWORD) durante a verificacao. O deploy pode ter rodado; confira os containers na VPS."
    exit 5
  fi
  if [ "$code" -eq 0 ]; then
    stable=$((stable + 1))
    [ "$stable" -ge "$STABLE_CHECKS" ] && break
  else
    stable=0
    if [ "$attempt" -ge "$VERIFY_ATTEMPTS" ]; then
      echo "::error::Algum container nao ficou de pe depois do deploy. Ultimas linhas dos logs:"
      for svc in $SERVICES; do
        echo "----- $svc"; vps "docker logs --tail 25 '$svc' 2>&1" || true
      done
      exit 1
    fi
  fi
  attempt=$((attempt + 1))
  sleep "$VERIFY_DELAY"
done
echo "Deploy concluido."
