# Try-out on Railway (no GPU)

This puts the app, its database and FotoField online so anyone can open it in a browser. **Railway has no GPU.** Editing, browsing
and organising run there. For anything that needs a graphics card, a visitor sees one choice: their own Comfy key, or the free app.
You can add free pictures on a rented card with a few variables, see [HOSTED-GPU.md](HOSTED-GPU.md).

## Steps (about ten minutes)

1. In Railway: **New Project → Deploy from GitHub repo** and choose this repository. Railway finds `Dockerfile` and `railway.json`.
2. Add the database: **New → Database → PostgreSQL**.
3. In the app service, **Variables**: `DATABASE_URL` as a reference `${{Postgres.DATABASE_URL}}`. Then choose one:
   - **Open:** set `OPEN_ACCESS=1`. Every browser gets its own guest workspace, no account needed; visitors never see each other's files.
     To render, a visitor picks **Use with Comfy Cloud** (welcome card, **Run on → Comfy Cloud** or the account menu) and pastes their own
     Comfy Cloud API key. The key stays in their browser and goes with each request; the server keeps it in memory only, never on disk,
     and renders run on that visitor's Comfy account and credits. After a restart the next request from that browser hands the key back.
     Each guest's files are also copied into their browser (Cache Storage, `public/sw.js`), and FotoField documents stay there only. Once the
     browser holds a checked copy and no run is working, the server drops the bytes and keeps the row; a later render sends the file back. A guest workspace not visited for 24 hours is deleted with all its files and records (`GUEST_IDLE_HOURS` changes the wait); a run
     still in flight keeps it until the next hourly sweep.
   - **With a sign-in wall:** leave `OPEN_ACCESS` unset and set `BOOTSTRAP_EMAIL` and `BOOTSTRAP_PASSWORD` (a long password you choose, at least 12
     characters) and give the guest those details.
4. **Volumes:** add a volume to the app service mounted at `/data` (uploads and generated files, plus the generated `master.key`).
5. **Settings → Networking → Generate domain.** With the sign-in wall, the first start creates the guest account and fills its
   Library with the example pictures and clips. Open the domain.

## Notes

- Worker addresses that point inside the host (localhost, private ranges, `*.railway.internal`, cloud metadata) are refused (`COMFYFIELD_PUBLIC_TRYOUT=1`, set in the Dockerfile), so a visitor cannot make the server reach your database or other services. New workers are refused altogether unless their origin is in `COMFYFIELD_WORKER_ALLOWLIST` (comma separated); to connect a GPU worker later, set that variable to its address first.
- The ComfyUI node editor listens on its own port and cannot be reached through one public domain; it stays unavailable here.
- With the sign-in wall, you can delete `BOOTSTRAP_PASSWORD` from the variables after the first start; the account stays.

## Variables

Only the first two are needed. Everything else has a working default or switches something extra on.

| Variable | Who supplies it | What it does |
|---|---|---|
| `DATABASE_URL` | Railway: `${{Postgres.DATABASE_URL}}` | the database, accounts included |
| `OPEN_ACCESS` | you: `1` | open site, one private workspace per browser, accounts on |
| `PUBLIC_ORIGIN` | you: `https://www.creativefield.app` | the address people use. **Needed with your own domain**, otherwise Railway's generated one is used and sign-in from yours is refused |
| `CREATIVEFIELD_OPERATOR_IDS` | you, after your first sign-up | account numbers that see the Overview (Account → Privacy shows yours), comma separated. Never an email address |
| `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET` | optional, Google Cloud console, free | "Continue with Google". Callback: `<PUBLIC_ORIGIN>/api/v1/auth/account/callback/google` |
| `GITHUB_OAUTH_CLIENT_ID`, `GITHUB_OAUTH_CLIENT_SECRET` | optional, GitHub developer settings, free | "Continue with GitHub". Callback: `<PUBLIC_ORIGIN>/api/v1/auth/account/callback/github` |
| `RUNPOD_API_KEY`, `RUNPOD_ENDPOINT_ID`, `CREATIVEFIELD_GPU_DAILY_USD`, `CREATIVEFIELD_GPU_USD_PER_SECOND`, `CREATIVEFIELD_GPU_ACCOUNT_DAILY`, `CREATIVEFIELD_GPU_MAX_SECONDS` | optional, costs money | free pictures on a rented card, all six or none ([HOSTED-GPU.md](HOSTED-GPU.md)) |
| `MASTER_KEY` | optional | protects stored keys. Without it, one is made on `/data`; losing the volume then loses the stored keys |
| `GUEST_IDLE_HOURS` | optional, default 24 | when an unvisited guest workspace is deleted. Accounts are never deleted this way |
| `CREATIVEFIELD_ACCOUNTS` | optional: `off` | no accounts, guests only |
| `CREATIVEFIELD_TELEMETRY` | optional: `off` | no daily totals: nothing is counted. Totals already stored stay until their 13 months end |
| `GITHUB_TOKEN` | optional | a read-only GitHub token with no extra rights. Without it the download version beside the button can be missing at times, because GitHub limits anonymous lookups; the button itself always works |
| `CREATIVEFIELD_CLIENT_IP_HEADER` | set by the start script on Railway | the header with the visitor's address, for sign-in limits. Set it only behind a proxy that overwrites that header |
| `BOOTSTRAP_EMAIL`, `BOOTSTRAP_PASSWORD` | only without `OPEN_ACCESS` | the one account behind the sign-in wall |
| `COMFYFIELD_WORKER_ALLOWLIST` | optional | addresses of your own ComfyUI workers people may connect |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `CREATIVEFIELD_OAUTH_PROVIDERS` | not needed | use a Supabase project for sign-in instead of the built-in accounts |

Railway sets `PORT`, `RAILWAY_PUBLIC_DOMAIN` and `RAILWAY_ENVIRONMENT_ID` itself; the image sets the rest.

## Accounts

With `OPEN_ACCESS=1` a visitor starts as a guest and can create an account with an email address and a password. No other service is involved.

- Signing up keeps the guest's work: the guest becomes the account. Signing in to an existing account opens that account's own work; guest work is never moved into it silently.
- The app sends no email. The address is a name to sign in with, is shown as unconfirmed, and never proves who somebody is. A forgotten password is replaced with the recovery code shown once at sign-up. Without the code nobody can recover the account, you included.
- The Comfy key for rendering is separate and stays in the visitor's browser.
- Google and GitHub sign-in appear when both of their variables are set. Only an address the provider has confirmed is accepted, and it never takes over an account that registered the same address with a password.
- Check once after switching on: sign up as a guest with a file, sign out, sign in, recover with the code, sign in from a second browser.
- Deletion requests appear in the Overview and are handled by hand.

## Daily totals

The site counts visits, opened areas, downloads, sign-ups, renders and install steps as one number per day. There is no cookie, address, prompt, file name or person in it. "Do not track" and Global Privacy Control are respected, and totals older than 13 months are deleted. An installed app sends its totals only after its owner switches on "Help improve CreativeField". Operators see the numbers in the Overview. Because nobody is identified, a determined person could inflate them; treat them as an indication.

The application PostgreSQL migrations store the profile and session history against the original user ID.  The JSON export covers profile, role memberships, account history and shared activity. Project files are separate.

Optional activity sharing defaults off. It records at most one entry per account, area and UTC date. An initial and then daily sweep removes entries at least 90 UTC days old. Turning off sharing removes all of that account's daily entries and excludes its runs from usage totals. Operational account history remains available. The Overview counts distinct participants, completed-day returns from opt-in and outcomes from retained runs. Never calculate a credit balance from this activity. Future cloud authorizations must verify the user, membership and idempotent job on the server.
