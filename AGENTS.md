# Development Guidelines

> See [README.md](./README.md) for setup instructions. Deep references live in [docs/architecture.md](./docs/architecture.md), [docs/testing.md](./docs/testing.md), and [docs/frontend.md](./docs/frontend.md).

## Before Finishing a Task

- TypeScript passes: `bun check` and `bun check -p tests/e2e`
- Lint and formatting pass: `bun run lint` and `bun run format:check` (`bun run lint:fix` / `bun run format`)
- Impacted tests pass: `bun run test:changed`

## Code Conventions

- **DRY & concise**: reuse existing patterns and naming. Functions in `server/`, `engine/`, `shared/`, `database/`, `content/`, `codegen/`, and `scripts/db/seeds/` stay at ≤ 80 own lines (`arkyvree/function-length`); split longer ones into named helpers above.
- **No rule silencing**: never add lint disable comments (`arkyvree/no-disable-comments`, verified by `tests/lint/disableComments.test.ts`) or `@ts-expect-error` / `@ts-ignore` / `@ts-nocheck` (`typescript/ban-ts-comment`). Fix the code or rule instead.
- **Comments** (`arkyvree/comment-style`): one `/** … */` directly above a declaration (or at file top with a blank line below); `//` inline in code directly above or beside what it explains. No section banners, detached comments, or `/* … */` (tool directives like `// oxfmt-ignore` and JSX `{/* … */}` are preserved).
- **Control flow & functions**: omit braces on single-line bodies, keep braces consistent across `if`/`else` chains (`curly`); use expression arrows `() => value` when returning directly (`arrow-body-style`); declare module-level functions as `function` declarations with typed parameters, reserving arrows for callbacks (`arkyvree/function-declarations`); name `catch` and `onError` error bindings `error` (`arkyvree/error-names`).
- **Module state** (`arkyvree/module-state`): state kept between calls lives in a class exported as a shared instance (`export default new Telemetry()`). No top-level `let` or mutated bindings.
- **File layout & member order** (`arkyvree/file-layout`, `arkyvree/member-order`):
  - File order: imports → types (private, then exported; interfaces then aliases) → constants (private, then exported) → helpers → exports/classes/`describe` blocks → re-exports / default export value → script run steps (scripts only). Test helpers sit outside `describe`.
  - Declarations, class members, interface/type members, explicit-value enums, export lists, and re-exports sort A–Z (case-insensitive) within each group, sync before async.
  - Class groups: constructor → static fields → static methods → readonly fields → other fields → abstract methods → `override`s → private/protected methods → public methods (private → protected → public within each group).
  - Mark every overriding or abstract-implementing class member with `override` (`arkyvree/override-keyword`).
  - Routers register `.use()` first, `.route()` second, and routes last (sorted by HTTP method then path, fixed segments before params).
- **Formatting**: `oxfmt` (`bun run format`, 120 columns, sorted/grouped imports); data tables keep one row per line under `// oxfmt-ignore`.
- **TypeScript & typing**:
  - Strict typing; no `any` (`typescript/no-explicit-any` — use `unknown` + narrowing; rest `any[]` only where TS mixins require it).
  - Use `interface` for object shapes (`typescript/consistent-type-definitions`), `type` for unions/mapped/derived types. Never use `Record<string, …>` where a narrower constraint suffices.
  - Always use Hono's `InferResponseType` / `InferRequestType` in the frontend instead of duplicating API types.
- **Naming & files**:
  - PascalCase for components/classes, camelCase for functions, `use` prefix for hooks.
  - Class modules are named after their class (`arkyvree/class-file-names`: `EntitiesService.ts`, `Telemetry.ts`).
  - Client files (`arkyvree/component-files`, `arkyvree/hook-files`, `arkyvree/handler-names`, `arkyvree/constant-names`): PascalCase `.tsx` exports its matching component (or plural family); pages are `XPage.tsx` with `export default function XPage`; hooks live in `useX.ts` and return an object or single value (never a tuple); internal handlers are `handleX` and props `onX`; literal constants are `SCREAMING_CASE` (styles end in `_SX`).
  - Imports (`arkyvree/no-parent-imports`): use `@/` across directories (never `../`), `./x.ts` within the same folder, one import per module with inline `type` specifiers, and MUI only from `@mui/material`.
- **Shared & vocabulary surfaces**:
  - `shared/` holds runtime-agnostic cross-package types/helpers (`arkyvree/shared-runtime` forbids `bun` and `node:` imports in `shared/`, `vocabulary/`, and `engine/`). DB enums are mirrored in `shared/enums.ts` (`tests/shared/enums.test.ts`).
  - `vocabulary/<ruleset>/` holds static ruleset data only (`arkyvree/vocabulary-data`: no functions or classes).
- **Environment** (`arkyvree/environment`): read env vars exclusively through `server/environment.ts` (`readEnv`, `isProduction`, `isTest`, `isDevelopment`) — never `process.env` or `Bun.env` in `server/`, `engine/`, or `shared/`.

## Backend Architecture

The backend follows a 3-layer architecture (**Routers → Services → Repositories**) enforced by `lint/architecture.mjs`, `lint/methodNames.mjs`, and `lint/tables.mjs`. See [docs/architecture.md](./docs/architecture.md) for the full specification.

### Architecture Lint Rules

- `arkyvree/root-folders`: each root folder (`client/`, `server/`, `engine/`, `content/`, `codegen/`, `database/`, `shared/`, `vocabulary/`, `drizzle/`, `emails/`, `lib/`, `tests/`, `scripts/`) has one role and only crosses boundaries via declared `ROOT_FOLDERS` edges.
- `arkyvree/layers`: imports flow strictly downward (`server/database/` < `server/repositories/` < `server/cow/views/` < `server/cow/writes/` < `server/services/` < `server/jobs/` < `server/routers/`; `server/middlewares/` beside services; `server/cache/` isolated; `engine/core/` below `engine/rulesets/`).
- `arkyvree/engine-front-door`: code outside `engine/` enters through `@/engine/index.ts` (`Engine`, `RulesError`, handles). A ruleset's own seeders/codegen may `import type` row types from `engine/rulesets/<ruleset>/index.ts`.
- `arkyvree/one-engine-op`: each service/job action calls at most one engine verb operation, which answers it whole.
- `arkyvree/opaque-view`: the server never inspects a ruleset view outside `server/cow/views/`, reading only `rulesetData.cow`.
- `arkyvree/engine-classes` & `arkyvree/engine-sync`: engine areas are synchronous classes/concerns (no `async`/`await`/`Promise`, no exported standalone functions).
- `arkyvree/folder-index` & `arkyvree/re-exports`: code outside indexed folders enters through `index.ts`; re-exporting `index.ts` files only re-export; other modules export only what they declare.
- `arkyvree/ruleset-folders`: rulesets never import each other; shared code (`engine/core/`, `server/`, `client/`, etc.) never imports any ruleset outside the registries.
- `arkyvree/queries-in-repositories`, `arkyvree/generic-rows`, `arkyvree/table-names`: SQL queries live only in `server/repositories/` or `server/database/` (transaction handle named `tx`); raw generic tables stay inside `server/repositories/stored/`; server and `shared/` name entity kinds/targets, never DB tables (`getTableName`).
- `arkyvree/method-names` & `arkyvree/function-names`: public methods and exported functions use their layer's verb prefixes (no `ById`, `My`, or filter-word repository suffixes).
- `arkyvree/concern-shape`, `arkyvree/include-order`, `arkyvree/no-helpers-modules`: split large classes with stateless mixins in `concerns/` included alphabetically via `include()`; never create `helpers.ts` / `utils.ts` grab bags.
- `arkyvree/writes-in-transactions`: all repository writes/locks run on `tx` through `withWrite` or `server/services/writes/` aggregate lock helpers (never bare `withTransaction` or `Promise.all` on `tx`).
- `arkyvree/route-conventions`: use `validate` middleware, named param schemas, camelCase params, kebab-case segments, explicit status on `c.json`, and no `try` in `server/routers/api/`.
- `arkyvree/session-param` & `arkyvree/repository-instances`: name session params `session: Session` (`_session` if unused); always use shared repository instances from `@/server/repositories/index.ts`.
- `arkyvree/empty-list-reads`, `arkyvree/no-null-reads`, `arkyvree/order-through-repository`: short-circuit empty array filters without querying, return `undefined` (not `null`) on missing rows, and sort via `this.orderBy()` / `this.pageOrder()`.

### Permission Checks (Policy vs. Identity)

Permission gates determining whether a session may perform an action live in Policy classes under `server/services/policies/` (`CampaignsPolicy`, `CharactersPolicy`, `RulesetsPolicy`, `UsersPolicy`). Build policies with `await XPolicy.for(db, session, entity)` (never `new`), with synchronous `can*` / `is*` checks (`arkyvree/policy-shape`), throwing `ForbiddenError`, `ConflictError`, `UnprocessableEntityError`, or `NotFoundError` per [docs/access.md](./docs/access.md).

Inline `<x>.userId === session.userId` checks are acceptable only for **identity matches** (not throwing permission gates): e.g. `getOwnInvite` (`server/services/invites/inviteAnswers.ts`), OAuth self-linking (`existing.userId === session.userId`), or branching link targets in `ActivitiesService`. Anything that throws based on ownership belongs in a Policy.

## Frontend Architecture

Read [docs/frontend.md](./docs/frontend.md) before writing or changing anything under `client/`.

`tests/lint/documentation.test.ts` fails when a lint rule, shared component, or hook is missing from `AGENTS.md` or `docs/frontend.md`.

## Git

- Never commit image files. Attach screenshots directly to pull requests.
- Never commit or push without explicitly being asked to.
- Always ask before committing and before pushing — these are separate confirmations.

## Testing

See [docs/testing.md](./docs/testing.md) for test layout, transaction rollback semantics, E2E project mapping, selector gotchas, and the full list of `tests/support/` helpers.

- **No skips or mocks** (`arkyvree/test-conventions`): no `.skip`, `.only`, `.todo`, `.fixme`, `.if`/`skipIf`, `mock`, or `spyOn`; compare errors whole with `.toEqual(new XError("…"))` (or `thrownBy`), never `toThrow(new XError(…))` or `toMatchObject(error)`.
- **Awaited async matchers** (`arkyvree/awaited-expects`): `await` every `bun:test` `expect(…)` through `.resolves`/`.rejects` (since Bun 1.5 they return a promise), and no other `bun:test` matcher, which is synchronous. Playwright web-first assertions in `tests/e2e/` keep `await`.
- **Test placement** (`arkyvree/test-placement`): mirror module paths; put ruleset-specific tests in a `<ruleset>/` subfolder.
- **E2E**: setup via API (`tests/e2e/support/`), select by role/accessible name (never `data-testid`), import `test` from `tests/e2e/fixtures.ts` and `expect` from `@playwright/test`. Remember heading-sized `Typography` declares its `component` (`arkyvree/headings`).
- **Async subprocesses**: use `Bun.spawn` (awaited `exited`), never `Bun.spawnSync`, to avoid hanging `bun test --parallel`.

## Application Logic Docs

- [docs/architecture.md](./docs/architecture.md) — root-folder boxes, layers, transactions/locks, routes, services, repositories
- [docs/testing.md](./docs/testing.md) — test structure, DB rollback semantics, E2E setup, selector gotchas, `tests/support/` index
- [docs/frontend.md](./docs/frontend.md) — client conventions, shared components, hooks, UI patterns
- [docs/target-paths.md](./docs/target-paths.md) & [docs/customization.md](./docs/customization.md) — fields, modifiers, requirements
- [docs/rulesets.md](./docs/rulesets.md) — COW, extensions, forking, publishing, authorization, engine modules, adding a ruleset
- [docs/persistence.md](./docs/persistence.md) — archive vs hard-delete policy, generic tables
- [docs/packages.md](./docs/packages.md) — content packages, versioning, seed helpers
- [docs/caching.md](./docs/caching.md) — ruleset raw-tier cache, request dedup, composition, invalidation
- [docs/deployment.md](./docs/deployment.md) & [docs/self-hosting.md](./docs/self-hosting.md) — Fly.io topology, worker wake-up, env vars, ONCE self-hosting
- [docs/dnd3.5/rules-decisions.md](./docs/dnd3.5/rules-decisions.md) — settled per-ruleset rulings (`docs/<ruleset>/rules-decisions.md`)
- [docs/public-api.md](./docs/public-api.md) — `/v1` API keys, translators, OpenAPI
- [docs/mcp.md](./docs/mcp.md) — `/mcp` server and OAuth sign-in
- [docs/auth-routing.md](./docs/auth-routing.md) — auth/routing buckets, cookies, cross-tab behavior
- [docs/access.md](./docs/access.md) — policy matrix and actor definitions
- [docs/ui-buttons.md](./docs/ui-buttons.md) — action button color/variant conventions
- [docs/e2e-coverage.md](./docs/e2e-coverage.md) — E2E suite patterns and exclusions
- [help/](./help/README.md) & [CHANGELOG.md](./CHANGELOG.md) — user-facing help and changelog (update when changing user-visible behavior)
- Docs never copy code: name the file and symbol instead. Fenced blocks in markdown are only commands (`bash`, `sh`) or diagrams (`mermaid`, `text`), verified by `tests/lint/documentation.test.ts`.
