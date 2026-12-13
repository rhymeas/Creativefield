# Try-out on Railway (no GPU)

This puts the app, its database and FotoField online so anyone can open it in a browser. **Railway has no GPU**, so generating
(pictures, video, 3D, AI edits) does not run there. Everything that is editing, browsing and organising does: the interface, All
tools, the Library, FotoField (layers, masks, selections, brushes, crop, download), the model pages and the settings. To
generate, connect a ComfyUI worker later under *Team settings → Workers* (a Runpod pod, a Comfy Cloud key of a plan that allows
API use, or your own machine).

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

## Optional hosted accounts

With `OPEN_ACCESS=1`, the default experience remains a guest workspace with optional Comfy Cloud access. The app offers CreativeField sign-in once both Supabase settings are present. Keep the provider separate from the Comfy key used for rendering.

1. Use a dedicated Supabase Auth project. Enable email confirmation, configure production mail, and set the site URL to the canonical HTTPS origin. Allow the application callback at that origin with the `/?cf_state=*` query. Keep the wildcard within that parameter. Test that confirmation, magic and recovery mail each redirect with the original state. Open the latest link in the browser that requested it.
2. Configure the Railway service with `PUBLIC_ORIGIN` equal to that canonical origin without a trailing slash, `SUPABASE_URL` equal to the project's HTTPS API origin and `SUPABASE_ANON_KEY` equal to its publishable or anonymous key. Never supply a privileged key. Set these together after verifying provider settings.
3. Configure the OAuth clients and Supabase callback in each provider first. List only verified providers in `CREATIVEFIELD_OAUTH_PROVIDERS`, for example `google,github`. Leave it empty for email only.
4. To grant the private Overview tab, set `CREATIVEFIELD_OPERATOR_IDS` to the comma-separated Supabase Auth UUIDs of authorized operators. The default grants nobody access. Workspace roles and profile names cannot grant this permission. Review deletion requests there. Processing is manual and includes verifying ownership, handling shared projects and removing provider access. A request by itself deletes no account or project.
5. Check a new guest, registration, email return, sign-out, returning sign-in, password recovery, opt-in and withdrawal. Check the same browser with another account. A new identity keeps the guest workspace. An existing identity opens its own workspace. Browser copies of media and FotoField documents still depend on that device.

The application PostgreSQL migrations store the profile and session history against the original user ID. Supabase supplies verified identity only. No separate profile database or service-role key is required. The JSON export covers profile, role memberships, account history and shared activity. Project files are separate.

Optional activity sharing defaults off. It records at most one entry per account, area and UTC date. An initial and then daily sweep removes entries at least 90 UTC days old. Turning off sharing removes all of that account's daily entries and excludes its runs from usage totals. Operational account history remains available. The Overview counts distinct participants, completed-day returns from opt-in and outcomes from retained runs. Never calculate a credit balance from this activity. Future cloud authorizations must verify the user, membership and idempotent job on the server.
