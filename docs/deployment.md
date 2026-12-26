# Deployment

One Cloudflare Pages project serves both parts: `web/` (static admin
UI) and `functions/` (Pages Functions API), same origin. No separate
Worker, no CORS configuration.

## One-shot (recommended)

From the repo root, logged in with wrangler (`npx wrangler login`):

```sh
node scripts/deploy.mjs
```

The interactive TUI checks login, creates
`wrangler.toml` / `.dev.vars` from the committed `.example` templates if
missing, creates or reuses the `TOKENS_KV` KV namespace, prompts for the
Pages project name, admin password, and an optional first invite token,
sets Pages secrets, and deploys. `node scripts/deploy.mjs --dry-run`
rehearses the whole flow without changing anything.

## Manual

```sh
cp wrangler.toml.example wrangler.toml   # gitignored prod/local config
cp .dev.vars.example .dev.vars           # local dev only; dummy values
npx wrangler kv namespace create TOKENS_KV
# Paste the returned id into wrangler.toml [[kv_namespaces]].
# Namespace ids are not secrets, but this copy is gitignored by policy.
npx wrangler pages secret put ADMIN_PASSWORD --project-name legato-addon
npm run deploy
```

Secrets (Pages env vars, set via `wrangler pages secret bulk` by the
deploy script, or the dashboard):

| Secret | Required | Purpose |
| --- | --- | --- |
| `ADMIN_PASSWORD` | yes | Admin UI login. Unset → login answers 503 (fail closed). |
| `ADMIN_SESSION_SECRET` | recommended | HMAC key for admin sessions. Falls back to `ADMIN_PASSWORD` when unset. |

Invite tokens themselves are not secrets: they live in KV as ordinary
records and are minted/revoked from the admin UI.

Tokens minted in the UI expire 15 minutes after minting unless connected
(first authenticated request) before then. Connecting activates the
token permanently.

## Operations

- To pause the add-on, set `PAUSED = "true"` in `wrangler.toml` and
  redeploy. Search/stream answer 503 with `Retry-After: 21600`;
  manifests still respond.
- To revoke a person, revoke their token in the admin UI (Manage tab).
  Every token listed there is deletable.
- For a custom domain, attach it to the Pages project in the dashboard
  (Workers & Pages → project → Custom domains). Share links then use
  that origin; no code or config change needed.
- If you deployed the old standalone Worker earlier, delete it in the
  dashboard once Pages is live, so links do not split across two
  deployments.

## Local files that must never be committed

`wrangler.toml`, `.dev.vars`, `.env*` are gitignored. Only the matching
`.example` templates are tracked. Real secrets go through
`wrangler pages secret put/bulk`, never into files.
