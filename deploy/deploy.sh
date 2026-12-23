#!/bin/sh
# Puts the code on the cluster. Usage: CONTEXT=<cluster> deploy/deploy.sh
# With "keys" at the end it also copies the two AI keys, without showing them.
set -eu
cd "$(dirname "$0")/.."
KUBECTL="${KUBECTL:-kubectl}"
k() { "$KUBECTL" --context "$CONTEXT" "$@"; }
if [ "${1:-}" = keys ]; then
  node --input-type=module -e '
    const { loadConfig } = await import(process.cwd() + "/src/config.js");
    const c = loadConfig();
    if (!c.apiKey || !c.sarvamKey) { console.error("A key is missing."); process.exit(1); }
    const data = { MUSE_API_KEY: c.apiKey, SARVAM_API_KEY: c.sarvamKey };
    console.log(JSON.stringify({ apiVersion: "v1", kind: "Secret", metadata: { name: "keys", namespace: "agent-office" }, stringData: data }));
  ' | k apply --server-side -f - >/dev/null
  echo "The keys are saved on the server."
  exit
fi
code=$(mktemp)
trap 'rm -f "$code"' EXIT
COPYFILE_DISABLE=1 tar -czf "$code" src public package.json
k apply -f deploy/agent-office.yaml
k -n agent-office create configmap code --from-file=app.tgz="$code" --dry-run=client -o yaml | k apply --server-side -f -
k -n agent-office rollout restart deployment/agent-office
