# Deployment

One Cloudflare Pages project serves both parts: `web/` (static admin
UI) and `functions/` (Pages Functions API), same origin. No separate
Worker, no CORS configuration.

## One-shot (recommended)

From the repo root, logged in with wrangler (`npx wrangler login`):

```bat
deploy.bat
```

The interactive TUI (`scripts/deploy.mjs`) checks login, creates
`wrangler.toml` / `.dev.vars` from the committed `.example` templates if
missing, creates or reuses the `TOKENS_KV` KV namespace, prompts for the
Pages project name, admin password, and an optional first invite token,
sets Pages secrets, and deploys. `deploy.bat --dry-run` rehearses the
whole flow without changing anything.

## Manual

```sh
cp wrangler.toml.example wrangler.toml   # gitignored prod/local config
cp .dev.vars.example .dev.vars           # local dev only; dummy values
npx wrangler kv namespace create TOKENS_KV
# Paste the returned id into wrangler.toml [[kv_namespaces]].
# Namespace ids are not secrets, but this copy is gitignored by policy.
npx wrangler pages secret put ADMIN_PASSWORD --project-name legato-addon
npx wrangler pages secret put TOKENS_JSON --project-name legato-addon   # optional
npm run deploy
```

Secrets (Pages env vars, set via `wrangler pages secret bulk` by the
deploy script, or the dashboard):

| Secret | Required | Purpose |
| --- | --- | --- |
| `ADMIN_PASSWORD` | yes | Admin UI login. Unset → login answers 503 (fail closed). |
| `ADMIN_SESSION_SECRET` | recommended | HMAC key for admin sessions. Falls back to `ADMIN_PASSWORD` when unset. |
| `TOKENS_JSON` | optional | Extra invite tokens as `{"<token>":"label"}`. UI-minted tokens in KV work without it. |

Tokens minted in the UI expire 15 minutes after minting unless connected
(first authenticated request) before then. Connecting activates the
token permanently.

## Operations

- **Pause:** set `PAUSED = "true"` in `wrangler.toml` and redeploy.
  Search/stream answer 503 with `Retry-After: 21600`; manifests still
  respond.
- **Revoke a person:** revoke in the admin UI (KV tokens), or remove the
  entry from `TOKENS_JSON`, re-run `pages secret put`, and redeploy.
- **Custom domain:** attach it to the Pages project in the dashboard
  (Workers & Pages → project → Custom domains). Share links then use
  that origin; no code or config change needed.
- **Old standalone Worker:** if you deployed one earlier, delete it in
  the dashboard once Pages is live, so links do not split across two
  deployments.

## Local files that must never be committed

`wrangler.toml`, `.dev.vars`, `.env*` are gitignored. Only the matching
`.example` templates are tracked. Real secrets go through
`wrangler pages secret put/bulk`, never into files.
