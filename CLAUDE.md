# HomeCare — guide for Claude Code (shared by the whole team)

On-demand home services platform (cleaning, repair, appliance care). SE405 capstone, 4 developers.
Customers and technicians use the Expo mobile app, admins the web operations console.

## Stack & layout

pnpm monorepo (Node ≥ 22, pnpm 10 via corepack):

| Path                             | What                                                                                                                                                                                                                                                |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `backend`                        | NestJS 11 modular monolith. Roles: `api` (HTTP/WS, behind Nginx) and `worker` (outbox relay, jobs) — same image                                                                                                                                     |
| `backend/prisma/schema/*.prisma` | Prisma 7 schema, **one file per module** (owner in header)                                                                                                                                                                                          |
| `frontend`                       | React 19 + Vite + Tailwind **3.4.19** + lucide-react **1.71.0** (both pinned to the prototype's versions) + TanStack Query + react-router 7. Admin console on the real API; frozen customer/technician screens on mock data in `frontend/src/mocks` |
| `mobile`                         | Expo SDK 58 app for customers + technicians: Expo Router (`src/app`), NativeWind 4.2.7 on Tailwind 3.4.19 (same classes as the prototype), lucide-react-native 1.71.0. See `mobile/README.md`                                                       |
| `payment-sandbox`                | Mock VNPay gateway (package 1, see ADR-0003 and ADR-0009)                                                                                                                                                                                           |
| `packages/shared`                | zod schemas, enums, error codes, socket events — the contract between server and clients                                                                                                                                                            |
| `infra/`                         | docker compose (dev deps; full LB stack), Nginx, Prometheus/Grafana                                                                                                                                                                                 |
| `docs/`                          | `README.md` (index), `luong-app.md` (app flows today), `architecture/system-design.md`, `architecture/payments.md` (money flow), `deploy.md` (staging on AWS), `adr/`, `specs/`, `team.md`                                                          |
| `legacy/`                        | Old JS prototype = the **UI specification**. Its screens live 1:1 in `frontend` (see `docs/frontend-migration.md`). Never import from it.                                                                                                           |

## Commands

```bash
pnpm install                 # also builds packages/shared
pnpm infra:up                # Postgres, Redis, Mailpit, MinIO (Docker)
cp .env.example backend/.env
pnpm db:migrate              # apply/create migrations (dev)
pnpm db:seed                 # sample data; seed accounts + password from SEED_* in backend/.env
pnpm dev                     # api :4000 (Swagger /api/docs) + web :3020 (proxies /api)
pnpm lint | pnpm typecheck | pnpm test | pnpm test:e2e   # e2e needs infra:up, uses DB homecare_test
pnpm stack:up                # Nginx LB :8080 + 3 API replicas + worker (production-like)
pnpm obs:up                  # + Prometheus :9090, Grafana :3001
```

## Architecture rules (do not break these)

1. **Module boundaries.** Business code lives in `backend/src/modules/<module>/`. Other modules import it **only via its `index.ts`**; `common/` + `infra/` (shared kernel) never import modules. ESLint enforces this. Never query another module's tables — call its service or consume its events.
2. **Server is the source of truth.** Clients send ids, never prices/amounts/status/owner ids. Prices are computed from catalog rows; status changes go through the module's state table (`<module>.state.ts`).
3. **Auth by default.** Global guards: Throttler → JwtAuthGuard → RolesGuard. Use `@Public()` only deliberately, `@Roles(...)` for privileged routes, `@CurrentUser()` for the caller. Every query on user-owned data filters by owner (IDOR).
4. **Validation.** zod schemas (`.strict()`) in `packages/shared`, used via `createZodDto`. Errors: throw `AppException` with an `ErrorCode`; clients branch on `code`.
5. **Consistency.** State change + history + `AuditService.record(..., tx)` + `OutboxService.enqueue(tx, ...)` in one `prisma.$transaction`. Event handlers are idempotent (at-least-once). Money-creating POSTs need `Idempotency-Key`.
6. **Stateless replicas.** No in-memory state that must be shared (sessions, rate limits, socket rooms): use Postgres/Redis. Socket.IO uses the Redis adapter, clients `transports: ['websocket']`.
7. **Migrations** are backward compatible (expand → migrate → contract); never edit a merged migration.
8. **Secrets** never in code, logs or commits. `.env` is git-ignored; production refuses dev secrets.

Reference implementation for all of the above: `backend/src/modules/identity` + `backend/test/auth.e2e-spec.ts`.

## Conventions

- **Clients.** Customers and technicians use the Expo app (`mobile/`); the web is for admins only. The web customer/technician screens (`frontend/src/features`, `layouts/CustomerLayout.jsx`, still on mock data in `frontend/src/mocks`) are **frozen**: do not wire or edit them; they stay, with `legacy/`, as the UI reference. Design endpoints for the app; they do not have to match the mock shapes.
- **UI = the prototype.** App screens match the prototype at least 90% (colours, fonts, icons, wording; phone layout allowed). Never upgrade Tailwind (3.4.19) or lucide (1.71.0) on web or app. New web screens (admin console) reuse the same visual language.
- App: never pass a function as `style` to `Pressable` (NativeWind drops it on phones); use `Press` from `@/ui`.
- Docs describe the app as it runs today, one spec per flow, no per-ticket files; update the spec in the same PR and keep `docs/README.md` current.
- Code, identifiers, commits: English. UI text, user-facing error messages, docs: Vietnamese.
- Branches: start from `dev`, name `feat/<module>-<topic>` / `fix/...` / `chore/...`, open the PR **into `dev`** (staging). Only a release PR `dev → main` or `hotfix/*` may target `main` (CI job "Branch policy" enforces it). Merge method: feature PRs into `dev` are **squashed**; release `dev → main`, `hotfix/*` and `main → dev` syncs use a **merge commit** (never squash a release, or `main` drifts from `dev`). See ADR-0007.
- Conventional Commits; PR template checklist must be satisfied. No AI co-author trailers in commits.
- Staging runs on AWS from `dev`; each merge deploys after the lead approves `staging-build`. A PR that changes an API contract in `packages/shared` needs a new APK built from the same commit (`docs/deploy.md`).
- Refunds of gateway payments go to the in-app wallet, never call the gateway refund for new ones (`docs/specs/wallet.md`).
- Money = `Int` VND. Ids = UUID v7. Times = `timestamptz`.
- Web: access token in memory only (`frontend/src/lib/api-client.ts`); never localStorage.

## Team ownership

Work is split by business flow (since 2026-11-28), each package owned end to end (API, DB, app/web screens, tests): 1 = booking + payments + CI/CD (catalog, booking, payments, customer-debts, wallet, payment-sandbox, job queue), 2 = dispatch + technician operations (dispatch, technician, tracking, photo storage), 3 = communication (realtime, notifications, support, assistant/AI), 4 = account, home and recommendations (identity, profile, devices/QR, recommendation, mobile shell). Each module has exactly one owning package. See `docs/team.md`; business rules in `docs/specs/luong-nghiep-vu.md`. Shared kernel changes need two reviewers.

## How to work here (installed plugins + project skills)

| Phase                | Use                                                                                                           |
| -------------------- | ------------------------------------------------------------------------------------------------------------- |
| Clarify idea         | `superpowers:brainstorming`, `agent-skills:interview-me`                                                      |
| Spec / design        | project skill `homecare-feature-workflow`, agent `homecare-architect`, `c4-architecture`, `database-design`   |
| Plan                 | `superpowers:writing-plans`, `agent-skills:planning-and-task-breakdown`                                       |
| Build                | project skill `nest-module`, `superpowers:test-driven-development`, `frontend-design`, `payment-processing`   |
| Debug                | `superpowers:systematic-debugging`                                                                            |
| Verify               | `superpowers:verification-before-completion` — show command output before claiming done                       |
| Review               | agent `homecare-reviewer` (+ skill `homecare-review`), `pr-review-toolkit`, `agent-skills` `security-auditor` |
| Ship                 | `commit-commands` (`/commit`), `cicd-automation`, `observability-monitoring`                                  |
| Thesis report/slides | `document-skills` (docx, pptx, pdf)                                                                           |

When a phase has a project skill and a plugin skill, the **project skill wins** (it encodes our rules).
