# Production server

Every release tag (`vX.Y.Z`) is deployed to the production server by the **Deploy** workflow
([`.github/workflows/deploy.yml`](../../.github/workflows/deploy.yml)) with docker compose, the
same `docker-compose.yml` as everywhere else. The server is the dedicated host that also runs
RINF Atlas, ViaFerra and the TripleTrail demo, whose TripleTrail holds the RINF data that Atlas
loads from ERA. Describe reads its pages from there.

## What a deploy does

1. Waits until **Publish images** has pushed the version's api and web images.
2. Connects over SSH, but only after the server's host keys match
   [`host-keys.sha256`](host-keys.sha256) (the same server as Atlas, so the same keys).
3. Copies the tagged `docker-compose.yml`, `.env.example` and `site/`, with `deploy/` from the
   commit the workflow runs at (so a fix to the deploy tooling also deploys older releases), to
   `/opt/rinf-describe/releases/<version>`. The shapes are in the api image.
   [`server.yml`](server.yml) is always added to the compose files: it keeps the web port on
   127.0.0.1.
4. Runs [`deploy.sh`](deploy.sh) there, which pulls the images (nothing changes if that fails),
   starts the release (`docker compose up -d`, project `rinf-describe`), points
   `/opt/rinf-describe/current` at it, waits up to 5 minutes for `/api/health`, and then asks
   each environment's SPARQL endpoint one `ASK` query (a warning in the log if one does not
   answer).

Describe keeps no state of its own: the page cache lives in memory and the sitemaps are rebuilt
once a day, so a deploy backs nothing up. A pre-release tag (`v1.4.0-rc1`) is not deployed.

## Checking the server

Run **Deploy** by hand with action **check**: it verifies the host keys and the SSH login and
prints the server's layout (OS, CPU and memory, disk, Docker and its compose projects,
containers and their ports, volumes, whether ports 80, 443 and 8090 are free, whether ufw is
active, the host Caddy's site addresses, the shared TripleTrail network, `/opt`). It changes
nothing. The repository is public and so is the run's log: the check prints layout facts only.

## Going back

Run **Deploy** by hand (Actions > Deploy > Run workflow) with the older version.

## Once, before the first deploy

- In GitHub, **Settings > Environments > production**: the secret `DEPLOY_SSH_KEY` (a private
  key in OpenSSH format whose public key is in the server's `authorized_keys`; a key only for
  this, e.g. `ssh-keygen -t ed25519 -C rinf-describe-deploy`) and the variables `DEPLOY_HOST`
  (default `95.216.102.116`), `DEPLOY_USER` (default `root`; any other user needs
  passwordless sudo) and `DESCRIBE_PUBLIC_URL` (e.g. `https://rinf-describe.matdata.eu`).
  Required reviewers on the environment make every deploy wait for an approval, if wanted.
- Deploy the TripleTrail demo first, so its network `tripletrail-shared` exists (see below).
- The first deploy writes `/opt/rinf-describe/.env` from `.env.example` with
  `DESCRIBE_PUBLIC_URL`, `DESCRIBE_TRUSTED_PROXIES=172.16.0.0/12` (the Docker bridge, through
  which the host's Caddy reaches the web container) and, when the shared TripleTrail's network
  exists, the three settings below. Later deploys never change it; edit it on the server and
  deploy again.
- Reverse proxy: the web app listens on `127.0.0.1:8090` only (Docker's published ports bypass
  ufw). Add [`Caddyfile.describe`](Caddyfile.describe) to the host's Caddy with the real host
  name and point DNS at the server, proxied through Cloudflare (orange cloud). It needs the host
  Caddyfile's Cloudflare `trusted_proxies` and its `access_log` snippet (ViaFerra's
  `deploy/host/Caddyfile`); it sets HSTS itself, and the web container sends the other security
  headers. It sends the visitor's address alone in
  `X-Forwarded-For`, so the web container's rate limit counts each visitor, not Cloudflare's edge.
- Privacy page: put the instance's statement in `/opt/rinf-describe/site/privacy.html`; every
  deploy copies it into the release's `site/` ([docs/privacy.md](../../docs/privacy.md)).
  RINF Atlas's `deploy/server/privacy.matdata.html` is a starting point, adapted to Describe.

Ports in use on the host: Describe 8090 (web) on 127.0.0.1; Atlas 8080 and 8079; ViaFerra's
demo 8091 and 8010; the TripleTrail demo 8093.

## On the shared TripleTrail

On the production server Describe does not ask ERA's public SPARQL endpoint for every page: it
reads the copy that RINF Atlas keeps in the TripleTrail demo's TripleTrail
([Matdata-eu/tripletrail-demo](https://github.com/Matdata-eu/tripletrail-demo),
`deploy/shared-host/`, in `/opt/tripletrail-demo`), datasets `rinf-prod` and `rinf-uat`. Each
holds ERA's named graphs (the infrastructure managers' graphs, the ontology, SKOS concept
schemes and ERA's SHACL shapes), loaded and kept current by Atlas's worker.

- `DESCRIBE_TRIPLETRAIL_NETWORK=tripletrail-shared` in `/opt/rinf-describe/.env` makes
  `deploy.sh` add [`shared-tripletrail.yml`](shared-tripletrail.yml): the API joins that
  network, where the demo's server answers as `tripletrail`.
- `DESCRIBE_SPARQL_PROD=http://tripletrail:7878/rinf-prod/query` and
  `DESCRIBE_SPARQL_UAT=http://tripletrail:7878/rinf-uat/query` point the environments at those
  datasets. Describe only reads, so it needs no token.
- The dataset explorer (publisher and publication date of a graph) and the search box
  (`DESCRIBE_ATLAS_URL`) stay as they are: ERA's API and RINF Atlas.
- To go back to ERA's endpoints, remove the three lines from `.env` and deploy again.

Without `DESCRIBE_TRIPLETRAIL_NETWORK` the API asks ERA's endpoints, as everywhere else.
`/opt/rinf-describe/local.yml` is read after the other compose files for anything else of this
server only.
