# Sapien Agro Suite — Frontend

Agrovet ERP + POS frontend (TanStack Start / React 19 / Tailwind v4) for
Sapien Farmcare. It talks to the canonical **Laravel API** (`/api/v1`) through a
Supabase-compatible client shim in `src/integrations/api/client.ts`, so all
pages, offline sync, and business logic are preserved.

## Repository layout

- `src/` — application code (pages, components, hooks, API client, offline sync)
- `spa/` — SPA-mode entry used by `vite.spa.config.ts`
- `pos-desktop/` — Electron desktop shell with an embedded local API + printer bridge
- `docs/api/openapi.yaml` — versioned OpenAPI 3 contract for the Laravel API
- `docs/LOVABLE_HANDOFF.md` — handoff package for UI transformation (read this first)
- `supabase/` — legacy Supabase migrations (historical; the API is Laravel)

## Prerequisites

- Node.js 20+ (or Bun — `bun.lock` is provided)
- A running Laravel API (see `docs/LOVABLE_HANDOFF.md` for startup instructions)

## Setup

```bash
npm install          # or: bun install
cp .env.example .env # then edit VITE_API_URL if needed
```

`.env.example` ships safe placeholders only — never commit real `.env` files.

## Development

```bash
npm run dev          # Vite dev server (default http://localhost:5173)
npm run build        # production build
npm run preview      # preview the production build
npm run test         # vitest run (unit tests)
npm run lint         # eslint
npm run format       # prettier
```

## API configuration

| Variable | Purpose | Default |
|---|---|---|
| `VITE_API_URL` | Laravel API base **including** `/api/v1` | `http://127.0.0.1:8000/api/v1` |
| `API_URL` | Server-side base for TanStack server functions | falls back to `VITE_API_URL` |
| `VITE_BRIDGE_STATUS_URL` / `VITE_BRIDGE_STATUS_KEY` | Optional bridge status page source | unset |
| `VITE_DOWNLOADS_URL` | Optional downloads base override | `/downloads` |

Authentication is a Sanctum bearer token stored in `localStorage`
(`sapien.api.session`). Login: `POST {VITE_API_URL}/auth/login`.

## Backend (Laravel API)

The API lives in the sibling `backend/` directory of the monorepo (not in this
repository). Quick start:

```bash
cd backend
php artisan migrate
SEED_ADMIN_EMAIL=admin@sapien.local SEED_ADMIN_PASSWORD='choose-a-password' php artisan db:seed
php artisan serve --host=127.0.0.1 --port=8000
```

Demo login after seeding: `admin@sapien.local` / the password you seeded.

See `docs/LOVABLE_HANDOFF.md` for the full contract, screen inventory,
connectivity notes, and Lovable instructions.
