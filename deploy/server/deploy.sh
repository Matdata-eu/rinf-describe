#!/usr/bin/env bash
# Deploys one RINF Describe release on the server. The workflow .github/workflows/deploy.yml copies
# the tagged source (docker-compose.yml, .env.example, site/, deploy/) to
# $DESCRIBE_HOME/releases/<version> and runs this script from there, as root:
#
#   bash $DESCRIBE_HOME/releases/1.4.0/deploy/server/deploy.sh 1.4.0
#
# Layout:  $DESCRIBE_HOME/.env                the settings, kept across releases (made on first run)
#          $DESCRIBE_HOME/releases/<version>   one folder per release, its .env a link to the above
#          $DESCRIBE_HOME/current              link to the release that runs
#          $DESCRIBE_HOME/site/privacy.html    the instance's privacy page, copied into each release
#          $DESCRIBE_HOME/local.yml            optional extra compose file of this server only
#
# Describe keeps no state of its own (its caches and sitemaps are rebuilt), so nothing is backed
# up. Nothing is rolled back automatically either: deploy an older version to go back.
set -euo pipefail
VERSION="${1:?usage: deploy.sh <version>}"
DESCRIBE_HOME="${DESCRIBE_HOME:-/opt/rinf-describe}"
KEEP_RELEASES="${KEEP_RELEASES:-5}"
REL="$DESCRIBE_HOME/releases/$VERSION"
say() { echo "== $(date -u +%H:%M:%S) $*"; }

[ -f "$REL/docker-compose.yml" ] || { echo "no release at $REL" >&2; exit 1; }

# Settings: made once, then only edited by hand on the server. When the TripleTrail that RINF
# Atlas fills (the TripleTrail demo's, on the network tripletrail-shared) runs on this host, the
# first deploy reads RINF from its datasets rinf-prod and rinf-uat instead of ERA's endpoint.
SHARED_NETWORK="${SHARED_NETWORK:-tripletrail-shared}"
if [ ! -f "$DESCRIBE_HOME/.env" ]; then
  say "first deploy: writing $DESCRIBE_HOME/.env from .env.example (edit it later as needed)"
  install -d "$DESCRIBE_HOME"
  # DESCRIBE_VERSION is left out: each deploy names its version. The Docker bridge is the only
  # proxy in front of the web container (the host's Caddy reaches it through a published port),
  # and Caddy sends the visitor's address alone in X-Forwarded-For (Caddyfile.describe).
  sed -e "s|^DESCRIBE_PUBLIC_URL=.*|DESCRIBE_PUBLIC_URL=${DESCRIBE_PUBLIC_URL:-}|" \
      -e "s|^DESCRIBE_TRUSTED_PROXIES=.*|DESCRIBE_TRUSTED_PROXIES=172.16.0.0/12|" \
      -e "/^DESCRIBE_VERSION=/d" \
      "$REL/.env.example" > "$DESCRIBE_HOME/.env"
  if docker network inspect "$SHARED_NETWORK" >/dev/null 2>&1; then
    say "first deploy: reading RINF from the shared TripleTrail (network $SHARED_NETWORK)"
    printf '%s\n' "DESCRIBE_TRIPLETRAIL_NETWORK=$SHARED_NETWORK" \
      "DESCRIBE_SPARQL_PROD=http://tripletrail:7878/rinf-prod/query" \
      "DESCRIBE_SPARQL_UAT=http://tripletrail:7878/rinf-uat/query" >> "$DESCRIBE_HOME/.env"
  else
    say "first deploy: no network $SHARED_NETWORK, so RINF comes from ERA's endpoints"
  fi
  chmod 600 "$DESCRIBE_HOME/.env"
fi
# A TripleTrail of another compose project (deploy/server/shared-tripletrail.yml).
shared=$(grep '^DESCRIBE_TRIPLETRAIL_NETWORK=' "$DESCRIBE_HOME/.env" | cut -d= -f2- || true)
if [ -n "$shared" ]; then
  docker network inspect "$shared" >/dev/null 2>&1 \
    || { echo "error: network $shared does not exist: deploy the TripleTrail demo first" >&2; exit 1; }
fi
ln -sfn "$DESCRIBE_HOME/.env" "$REL/.env"
# The instance's own privacy page (git-ignored, so not in the tagged site/): kept beside .env.
[ -f "$DESCRIBE_HOME/site/privacy.html" ] && install -D -m 644 "$DESCRIBE_HOME/site/privacy.html" "$REL/site/privacy.html"

# deploy/server/server.yml keeps the web port on 127.0.0.1 whatever .env says.
files="docker-compose.yml:deploy/server/server.yml"
[ -n "$shared" ] && files="$files:deploy/server/shared-tripletrail.yml"
[ -f "$DESCRIBE_HOME/local.yml" ] && files="$files:$DESCRIBE_HOME/local.yml"
compose() { (cd "$REL" && COMPOSE_FILE="$files" DESCRIBE_VERSION="$VERSION" docker compose "$@"); }

say "deploying $VERSION${shared:+ on the shared TripleTrail ($shared)}"
say "pulling images"
for attempt in 1 2 3; do
  compose pull --quiet && break
  [ "$attempt" = 3 ] && { echo "error: pull failed three times; nothing changed" >&2; exit 1; }
  sleep 20
done

say "starting $VERSION"
compose up -d --remove-orphans
# The web's bind mount (site/) points into the release folder, which a redeploy of the same
# version replaces: recreate it so it sees the new one.
compose up -d --no-deps --force-recreate describe-web
ln -sfn "$REL" "$DESCRIBE_HOME/current"

say "waiting for the api"
port=$(grep '^DESCRIBE_PORT=' "$DESCRIBE_HOME/.env" | cut -d= -f2- || true); port="${port:-8090}"
for _ in $(seq 30); do
  if curl -fsS "http://127.0.0.1:$port/api/health" >/dev/null 2>&1; then
    say "up: http://127.0.0.1:$port answers"
    # Each environment's SPARQL endpoint, as the API sees it: a warning only, since a page of the
    # other environments still works and ERA's endpoints have their own outages.
    compose exec -T describe-api python -c '
import httpx
from app.main import ENDPOINTS
for env, url in ENDPOINTS.items():
    try:
        r = httpx.post(url, data={"query": "ASK { ?s ?p ?o }"}, timeout=30,
                       headers={"Accept": "application/sparql-results+json"})
        r.raise_for_status()
        ok = r.json()["boolean"]
        print(f"   {env}: {url} answers" + ("" if ok else ", but holds no triples"))
    except Exception as e:
        print(f"::warning::{env}: {url} does not answer: {e}")' || true
    ls -1dt "$DESCRIBE_HOME"/releases/*/ | tail -n +"$((KEEP_RELEASES + 1))" \
      | while read -r old; do [ "$(readlink -f "$old")" = "$(readlink -f "$REL")" ] || rm -rf "$old"; done
    compose ps
    exit 0
  fi
  sleep 10
done
echo "error: /api/health did not answer within 5 minutes" >&2
compose ps
compose logs --tail 60 describe-api describe-web
exit 1
