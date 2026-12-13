# Preview sites on Cloudflare

Every pull request from a branch of this repository gets its own site, so a change can be
looked at before it is merged:

- pull request *n*: `https://pr-<n>-rinf-describe-preview.<subdomain>.workers.dev`, posted as
  a comment on the pull request and updated on every push; closing the pull request deletes it;
- `main`: `https://rinf-describe-preview.<subdomain>.workers.dev`.

`<subdomain>` is the account's workers.dev subdomain. Production is not involved: it stays on
the Hetzner server, deployed by a version tag ([deploy/server/README.md](../deploy/server/README.md)).

## What a preview is

A Cloudflare Worker ([`src/worker.ts`](src/worker.ts), [`wrangler.jsonc`](wrangler.jsonc)) that
serves the pull request's built web app (`web/dist`) and forwards `/api/` to the **production
API** (`https://rinf-describe.matdata.eu`), as nginx does in the web container. It also sends
the web container's security headers, answers `noindex` everywhere (`robots.txt` disallows all,
no sitemaps) and has no `/site/` pages, so no privacy link.

So a preview shows the pull request's changes to `web/`. Changes to `api/` or `shapes/` are
not running there: pages come out as production builds them, and the pull request comment says
so when the pull request touches those folders. Run the stack locally for those
(`docker compose up --build`).

To point previews at another API, change `API_ORIGIN` in `wrangler.jsonc` (both under `vars`
and `previews.vars`: previews take nothing from the top level).

## Setup, once

1. Cloudflare: the account's workers.dev subdomain must be on (Workers & Pages > your
   subdomain). Nothing else: the first run creates the Worker `rinf-describe-preview`.
2. A Cloudflare API token (My Profile > API Tokens > Create Token, template "Edit Cloudflare
   Workers", or a custom token with **Account > Workers Scripts > Edit**) for this account.
3. GitHub, **Settings > Secrets and variables > Actions**, repository secrets
   `CLOUDFLARE_API_TOKEN` (the token) and `CLOUDFLARE_ACCOUNT_ID` (the account's id, on the
   Workers & Pages overview).

Without the secrets the **Preview** workflow skips itself. Pull requests from forks get no
secrets, so no preview either.

Preview URLs are public. To require a sign-in, put Cloudflare Access in front of the Worker's
previews (Worker > Settings > Domains & Routes).

## Locally

```sh
(cd web && npm ci && npm run build)
cd preview && npm ci && npx wrangler dev     # http://localhost:8787, API: production
```
