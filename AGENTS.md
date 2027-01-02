# AGENTS.md

## Cursor Cloud specific instructions

### Project overview

This is **ヨソる (Yosoru)** — a Japanese prediction market platform built with Next.js (Pages Router) + Supabase. Users bet virtual points on outcomes of real-world events. It includes a PDCA automation pipeline that generates markets from news using Claude AI.

### Running the app

- **Dev server:** `npm run dev` (port 3000, listens on 0.0.0.0)
- **Lint:** `npx next lint` (uses `.eslintrc.json` → `next/core-web-vitals`)
- **Build:** `npm run build`
- **PDCA scripts:** `npm run pdca`, `npm run pdca:plan`, `npm run pdca:slot`

### Key architecture notes

- Single Next.js app (not a monorepo). Pages Router with `pages/` directory.
- Supabase client in `lib/supabaseClient.ts` gracefully handles missing config — the app renders a setup prompt page when `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` are not set.
- API routes live under `pages/api/`. Cron endpoints require `CRON_SECRET` header auth (see `lib/pdca/cronGuard.ts`).
- PDCA automation code is in `lib/pdca/`.
- AI voters ("AI有識者": 12 fictional experts, one per field; the 3-5 closest to a question vote) are in `lib/experts/`. They join the ranking with an "AI" badge and virtual points from the `ai_records` view. AI votes and human votes are always shown separately, never summed, never mixed into `pool`, and always labelled as AI. Never add fake human votes.
- Admins settle questions only from the "⚖️ 判定" tab (`/api/admin/judge`); never call `resolve_market` directly, or the reason and the X post are skipped.
- A question can have several correct options: `option_id` + `extra_option_ids` (use `answersOf()`). Everyone who picked any of them gets the same rate (total pool / sum of winning pools).
- Result judging is in `lib/judge/`. `rules.ts` holds the pure rules (a confirmed result needs 2+ independent sites). Judgments are stored as proposals; `publish_judgment()` in `supabase/sql/ai100_judge.sql` is the only path that publishes one and pays or refunds points.
- `/api/cron/pdca-hourly` (called by cron-job.org 5 times a day) runs everything: create a question (max 2/day; news questions must pass `lib/pdca/reviewDraft.ts` before they are published) → AI votes, judge → announce on X.

### Environment variables

See `pdca.env.example` for the full list. The following secrets are registered in Cursor Cloud Secrets and injected automatically on new sessions:
- `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY` — Supabase project (also needed in `.env.local` for Next.js client-side)
- `SUPABASE_SERVICE_ROLE_KEY` — for backend/cron operations
- `CRON_SECRET` — authenticates cron API calls
- `ADMIN_PASSWORD` — admin page login, 16+ characters (not registered yet; server-side only, never `NEXT_PUBLIC_`)

Additional optional vars:
- `ANTHROPIC_API_KEY` — AI question generation (PDCA)
- `TWITTER_API_KEY` / `TWITTER_API_SECRET` / `TWITTER_ACCESS_TOKEN` / `TWITTER_ACCESS_SECRET` — X auto-posting
- `JUDGE_MODE=auto` — publish AI judgments without admin approval (default: approval required)
- `AI_MONTHLY_USD` — monthly cap for AI votes and judging (default 5; spend is logged in `pdca_runs` as `ai_cost`, see `lib/ai/budget.ts`); `PDCA_DAILY_MARKETS` — new questions per day (default 2)
- `DISABLE_X_POST=true` — disables X auto-posting when set

**Important**: `NEXT_PUBLIC_*` vars must be in `.env.local` for Next.js to expose them client-side. On new sessions, create `.env.local` from the injected env vars:
```
echo "NEXT_PUBLIC_SUPABASE_URL=$NEXT_PUBLIC_SUPABASE_URL" > .env.local
echo "NEXT_PUBLIC_SUPABASE_ANON_KEY=$NEXT_PUBLIC_SUPABASE_ANON_KEY" >> .env.local
echo "SUPABASE_SERVICE_ROLE_KEY=$SUPABASE_SERVICE_ROLE_KEY" >> .env.local
echo "CRON_SECRET=$CRON_SECRET" >> .env.local
```

### Gotchas

- `next lint` is deprecated in Next.js 16+ but works fine on the current version (15.x). The warnings about `<img>` vs `<Image />` are non-blocking.
- The build output is in `.next/` — this directory is gitignored.
- No test framework is configured in this repo (no Jest, Vitest, etc.). Validation is done via lint + build + manual testing.
- Admin auth is server-side (`lib/adminAuth.ts`): `ADMIN_PASSWORD` (16+ chars) must be set or every admin API stays closed. Login sets a signed HttpOnly cookie. Every handler in `pages/api/admin/` must start with `requireAdmin(req, res)`.
- `place_bet` (the only write path for bets) is defined in `supabase/sql/security_lockdown.sql`; `resolve_market` uses unqualified table names, so callers need `public` in `search_path`.
- The browser must never write to admin-managed tables directly. Add an action to `pages/api/admin/data.ts` instead. DB permissions are defined in `supabase/sql/security_lockdown.sql`.
