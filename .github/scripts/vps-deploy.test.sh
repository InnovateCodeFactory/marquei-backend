#!/usr/bin/env bash
# Testes de vps-deploy.sh com um `sshpass` falso: cada chamada consome o proximo codigo de saida de
# $FAKE_CODES (separados por espaco); sem codigos restantes, sai com 0.
# Uso: bash .github/scripts/vps-deploy.test.sh
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/vps-deploy.sh"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

cat >"$TMP/sshpass" <<'FAKE'
#!/usr/bin/env bash
echo "chamada" >>"$FAKE_LOG"
read -r -a codes <<<"${FAKE_CODES:-}"
idx=$(( $(wc -l <"$FAKE_LOG" | tr -d ' ') - 1 ))
code="${codes[$idx]:-0}"
exit "$code"
FAKE
chmod +x "$TMP/sshpass"

fail=0
run_case() { # nome, codigos, esperado, variaveis extras...
  local name="$1" codes="$2" expected="$3"; shift 3
  : >"$TMP/log"
  env PATH="$TMP:$PATH" FAKE_LOG="$TMP/log" FAKE_CODES="$codes" \
    SSHPASS=x VPS_USER=u VPS_HOST=h SSH_RETRY_DELAY=0 VERIFY_DELAY=0 "$@" \
    bash "$SCRIPT" >"$TMP/out" 2>&1
  local got=$?
  local calls
  calls=$(wc -l <"$TMP/log" | tr -d ' ')
  if [ "$got" -eq "$expected" ]; then
    echo "ok   $name (saida $got, $calls chamadas)"
  else
    echo "FAIL $name: esperado $expected, obteve $got"; sed 's/^/     /' "$TMP/out"; fail=1
  fi
  LAST_CALLS="$calls"
}

run_case "tudo certo"                      ""            0
run_case "rede cai 2 vezes e volta"        "255 255"     0
[ "$LAST_CALLS" -eq 7 ] || { echo "FAIL esperava repeticao (chamadas: $LAST_CALLS)"; fail=1; }
run_case "rede nunca volta"                "255 255 255" 255 SSH_ATTEMPTS=3
[ "$LAST_CALLS" -eq 3 ] || { echo "FAIL deveria parar em 3 tentativas (chamadas: $LAST_CALLS)"; fail=1; }
run_case "senha recusada nao repete"       "5"           5
[ "$LAST_CALLS" -eq 1 ] || { echo "FAIL senha recusada nao pode repetir (chamadas: $LAST_CALLS)"; fail=1; }
run_case "erro remoto no deploy nao repete" "0 3"        3
[ "$LAST_CALLS" -eq 2 ] || { echo "FAIL erro remoto nao pode repetir (chamadas: $LAST_CALLS)"; fail=1; }
run_case "senha recusada na verificacao nao repete" "0 0 5" 5
[ "$LAST_CALLS" -eq 3 ] || { echo "FAIL senha recusada na verificacao nao pode repetir (chamadas: $LAST_CALLS)"; fail=1; }
run_case "container nao sobe"              "0 0 1 1 1"   1 VERIFY_ATTEMPTS=3
run_case "container cai e volta (3 checagens seguidas)" "0 0 0 1 0 0 0" 0
[ "$LAST_CALLS" -eq 7 ] || { echo "FAIL a queda devia zerar a contagem de estabilidade (chamadas: $LAST_CALLS)"; fail=1; }
run_case "servicos invalidos"              ""            64 SERVICES="api; rm -rf /"
run_case "tag invalida"                    ""            64 MIGRATOR_TAG='x y'

exit "$fail"
