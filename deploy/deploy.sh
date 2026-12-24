#!/bin/sh
# Puts the code on the cluster. Usage: CONTEXT=<cluster> deploy/deploy.sh
# With "keys" at the end it also copies the two AI keys, without showing them.
set -eu
cd "$(dirname "$0")/.."
KUBECTL="${KUBECTL:-kubectl}"
k() { "$KUBECTL" --context "$CONTEXT" "$@"; }
if [ "${1:-}" = keys ]; then
  uv run --frozen python -c '
import json, sys
from agent_office.config import load_config
c = load_config()
if not c.api_key or not c.sarvam_key:
    sys.exit("A key is missing.")
keys = {
    "AI_API_KEY": c.api_key, "AI_BASE_URL": c.base_url, "AI_MODEL": c.model,
    "PRICE_IN_USD": str(c.price_in), "PRICE_OUT_USD": str(c.price_out), "SARVAM_API_KEY": c.sarvam_key,
}
print(json.dumps({"apiVersion": "v1", "kind": "Secret", "metadata": {"name": "keys", "namespace": "agent-office"}, "stringData": keys}))
  ' | k apply --server-side -f - >/dev/null
  echo "The keys are saved on the server."
  exit
fi
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
uv export --frozen --quiet --no-dev --no-emit-project --no-header -o "$work/requirements.txt" >/dev/null
cp -R agent_office public "$work"
COPYFILE_DISABLE=1 tar -czf "$work/app.tgz" -C "$work" --exclude __pycache__ agent_office public requirements.txt
k apply -f deploy/agent-office.yaml
k -n agent-office create configmap code --from-file=app.tgz="$work/app.tgz" --dry-run=client -o yaml | k apply --server-side -f -
k -n agent-office rollout restart deployment/agent-office
