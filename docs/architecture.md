# Architecture Reference

Deep reference for the repository's root-folder boxes, layer boundaries, transactions, routes, services, and repositories. For the day-to-day checklist and lint rules, see [AGENTS.md](../AGENTS.md).

## Root-Folder Boxes (`arkyvree/root-folders`)

Each root folder is a box with one role, enforced by `lint/architecture.mjs` (`ROOT_FOLDERS`). A new root folder must be declared there first or every file in it fails lint.

- `client/` — the app's pages, calling the server's API. Imports `shared/`, plus types only from `engine/`, `drizzle/`, and `server/` (Hono's typed client, bundling no server code). Never imports `vocabulary/` directly: what it shows of a ruleset, the engine describes.
- `server/` — the API, which stores and transports. Imports `engine/` (through `engine/index.ts`), `shared/`, `vocabulary/`, `lib/`, `emails/`, and `drizzle/`.
- `engine/` — the rules, which compute over the data they're given. Imports `shared/`, `vocabulary/`, `lib/`, and types only from `drizzle/`. Pure and synchronous (`arkyvree/engine-sync`: no `async`, `await`, or `Promise`).
- `content/` — each ruleset's content, data only. Imports `shared/` and `vocabulary/`.
- `codegen/` — the parser reading books and writing generated content. Imports `engine/`, `shared/`, `vocabulary/`, `lib/`, `content/*/builders/`, and `content/*/data/feats/coreFeats.ts`.
- `database/` — the content packages' runner and seeders. Imports `engine/`, `shared/`, `vocabulary/`, `lib/`, `drizzle/`, `content/*/builders/`, `content/*/packages/`, and `server/repositories/stored/`. Narrow edges: `database/packages/nameBindings.ts` imports `server/cow/index.ts`; `database/seeders/*/characters/` imports `content/*/testData/`, `server/`, and `scripts/db/seeds/users.ts`.
- `shared/` — pure cross-package types and helpers (`shared/enums.ts` mirrors DB enums and is verified against the schema by `tests/shared/enums.test.ts`). Imports types only from `drizzle/`; never imports `bun` or `node:` (`arkyvree/shared-runtime`).
- `vocabulary/` — each ruleset's static data (lists, labels, tables, bounds, sizes, worn locations). No functions or classes (`arkyvree/vocabulary-data`). Imports `shared/` and types only from `drizzle/`.
- `lib/`, `emails/`, `drizzle/` — infrastructure that imports nothing from the app (`drizzle/database.ts` exports `Db`/`Transaction`; `drizzle/lockOrder.ts` exports `RULESET_LOCK_ORDER`).
- `tests/` and `scripts/` — orchestrate the boxes and may import anything (`scripts/db/seeds/` runs the seed users and each ruleset's `seedTestCharacters` via the content registry).

## Layer Boundaries (`arkyvree/layers`)

Inside each box, a layer imports only what sits below it:

- **Server**: `server/database/` < `server/repositories/` < `server/cow/views/` < `server/cow/writes/` < `server/services/` < `server/jobs/` < `server/routers/`.
  - `server/middlewares/` sits on `server/repositories/`, beside `server/services/`.
  - `server/cache/` is memoization only and imports none of `server/repositories/`, `server/cow/`, or `engine/`.
  - Copy-on-write read side (`server/cow/views/`): `withRulesetScope`, `RulesetViews`, `RawDataReader`, `CowDataReader`, `RulesetChanges`.
  - Copy-on-write write side (`server/cow/writes/`): `EntityEdit`, `EditTarget`, `CustomizationEdit`, `EntityNames`, `EntityUses`, `EntityCopy`, `EntityRevert`, `ExtensionDeparture`, `CustomizationCopies`, `findOwnedPairs`.
- **Engine**: `engine/core/` (evaluators, path language, view & copy-on-write, module contract in `engine/core/module/`) sits below `engine/rulesets/<ruleset>/` and names no ruleset, not even for a type.
- **Content (`content/<ruleset>/`)**: `builders/` (seed types & builders) sits below `data/` (hand-written rows) and `generated/` (codegen output, never wrapping `data/`), which `packages/` gathers. `testData/` holds dev/test characters. Shared core sits in `content/core/`.
- **Codegen (`codegen/<ruleset>/`)**: reads `builders/` and `coreFeats.ts`, never `generated/` or `packages/`. Shared core sits in `codegen/core/`.
- **Database (`database/`)**: `database/packages/` holds the runner and `RULESET_CONTENT` registry (`database/packages/registry.ts`); `database/seeders/<ruleset>/` reads package definitions rather than `data/` or `generated/`. Shared core sits in `database/seeders/core/` (`ContentSeeder`, `SeederState`, `concerns/`).

## Engine Front Door & Ruleset Isolation

- **`arkyvree/engine-front-door`**: code outside `engine/` enters through `@/engine/index.ts` (`Engine`, `RulesError`, handles, and operation types).
  - `Engine.for(scope)` binds a ruleset view (`.character(input)`, `.entities(type)`, `.owned(type, ownerId)`, `.modifiers(entityType, entityId)`).
  - `Engine.forRules(baseRules)` binds a base ruleset before any view (`.storage()`, `.copyOnWrite()`, `.content()`).
  - `Engine.describeCard(view, character, advancements, partial)` describes a character card with or without a loaded view.
  - A ruleset's own seeders and codegen (`database/seeders/<ruleset>/`, `codegen/<ruleset>/`) may also `import type` its row types from `engine/rulesets/<ruleset>/index.ts`.
- **`arkyvree/one-engine-op`**: each service/job action calls at most one engine verb operation, which answers it whole (a plan carries `describe(row)`, a picker carries its filters, a description carries everything a page shows). Noun-named handle builders (`for`, `forRules`, `character`, `entities`, `advancements`, `copyOnWrite`) and module declarations (`storage()`, `rules()`, `storages()`) do not count as operations.
- **`arkyvree/opaque-view`**: the server holds a ruleset's view only as the scope from `withRulesetScope`, reading only `rulesetData.cow` (never calling `RulesetViews.getData` directly outside `server/cow/views/`).
- **`arkyvree/engine-classes`**: each area of `engine/` is a class (or a base plus `concerns/` mixins), exporting classes, concerns, components, types, and data — never top-level functions.
- **`arkyvree/ruleset-folders`**: a ruleset's folders (`engine/rulesets/<r>/`, `content/<r>/`, `codegen/<r>/`, `database/seeders/<r>/`, `vocabulary/<r>/`, tests) never import another ruleset's; shared machinery (`engine/core/`, `content/core/`, `codegen/core/`, `database/seeders/core/`, `database/packages/`, `scripts/`, `server/`, `shared/`, `lib/`) names no ruleset outside the registries (`engine/api/Modules.ts`, `database/packages/registry.ts`).

## Transactions & Lock Ordering (`arkyvree/writes-in-transactions`)

- Every repository write or lock outside `server/repositories/` takes `tx`, never the shared `db`.
- Writes open transactions through `withWrite` (`server/database/withWrite.ts`, which sets `lock_timeout` and maps timeouts/deadlocks to 409) — never `withTransaction` directly.
- Aggregate writes go through `server/services/writes/`, which acquire locks via `Locks` (`server/repositories/Locks.ts`) before reading in the single global lock order: **users → rulesets (forks, extensions, bases) → campaigns → characters (masters first) → other rows (blobs, entity copies)**. `Locks` rejects out-of-order locking so deadlocks fail tests immediately.
- Aggregate write helpers:
  - Rulesets: `withRulesetWrite` (reads a fresh view under lock, see [caching.md](./caching.md#a-writes-fresh-view), giving `LockedRulesetScope`), `withLockedRuleset`, `withContributorsRuleset`
  - Characters: `withCharacterWrite`, `withLockedCharacter`, `withInviteCharacter`, `withCharacterCreate`
  - Campaigns: `withCampaignWrite`, `withInviteCampaign`, `withCampaignCreate`
  - Accounts: `withAccountWrite`, `withAccountFoundBy`, `withAccountDeletion`, `withNewAccount`, `withAccountJob`, `withSignInWrite`
  - Instance: `withInstanceWrite`, `withAdministeredAccount`
  - Attachments: `withAttachmentWrite`, `withNewBlob`, `withBlobDeletion`, `withBlobSweep`
- Services of those aggregates never call bare `withWrite`, and nothing outside `server/services/writes/` and `server/cow/` calls `Locks`.
- Await queries on `tx` sequentially, never in `Promise.all` (concurrent queries on one connection queue in pg today and throw in pg@9).

## Routes, Validation & Entity Fields (`arkyvree/route-conventions`)

- Routers export `export default new Hono()…` with middleware (`.use()`) first, sub-routers (`.route()`) second, and non-overlapping routes last, sorted by HTTP method then path (fixed segments before params).
- Validate inputs with `validate` from `@/server/middlewares/index.ts`.
- Path params are camelCase (`:modifierId`); fixed segments are kebab-case (`/read-all`).
- Route param schemas are named constants (`server/routers/api/validation.ts`: `idParam`, `characterIdParam`, `contributorParams`; customization: `entityParams`, `ownerParams`), never inlined in `validate("param", …)`. Paging uses `page`, `limit`, or `limitDefaultingTo(n)` from `schemaBuilders.ts`. Parse comma-separated query lists in the schema's `.transform()`.
- Body/query schemas shared across routes live at the router's top (`ownedBody`, `…Query`); shared field schemas are named for their value (`entityFields`, `sanitizedText`, `sanitizedEmail`, `characterName`, `campaignName`, `rulesetName`), never `…Schema`.
- Account text (email, username, password, codes) and invite emails sanitize via `sanitizedText` / `sanitizedEmail` (`shared/text.ts`'s `sanitizeText`). Character, campaign, and ruleset names use `sanitizeName` (trimmed and NFC-composed, never case-folded).
- Handlers read inputs into a `const` and destructure (`const { id } = c.req.valid("param")`), or pass the whole object as `body`/`query`.
- Every `c.json(…, status)` specifies an explicit status code; no `try` blocks in `server/routers/api/`. Thrown `RulesError`s and server errors flow to `application.ts`'s `onError` (`wrapNonErrors` normalizes non-`Error` throws first). `/v1` routes translate answers via `V1.*` (see [public-api.md](./public-api.md)).
- Entity fields and bounds belong to the engine: routes pass `entityBody` (`name`, `description`, `fields`, `links`) and the engine parses via `FieldCodec.parse`, throwing `RulesError.parse` (400 with field-level issues).
- Entity types use hyphenated slugs (`class-levels`, `z.enum(Engine.rules().standaloneKinds())`); activity targets use `TARGET_TYPES` (`shared/activityTargets.ts`), never DB table names (`arkyvree/table-names`). Use `Klass` only for the TypeScript type/value where `class` is reserved; use `class` in all keys, routes, and stored values.

## Services & Concerns

- Where code goes:
  - Small step for one class → `private` method on that class.
  - Methods on `this` split out of a large class or shared across classes → a concern mixin in `concerns/` included via `include(Base, A, B)` (`lib/mixins.ts`), concerns sorted A–Z (`arkyvree/include-order`). Concerns add methods only, never state (`arkyvree/concern-shape`); shared state lives in a base class (e.g. `CombatState`, `SpellcastingState`, `RulesetRoles`).
  - Stateless function shared across services/jobs/tests → named module in the owning domain folder, exported via its `index.ts`. Never a `helpers.ts` or `utils.ts` grab bag (`arkyvree/no-helpers-modules`).
  - SQL query → repository method (`RulesetEntities` for cross-kind queries).
  - Ruleset rule → operation on `engine/rulesets/<ruleset>/`, dispatched via `Engine`.
- Each service is a class exporting its single shared instance (`export default new XService()`), called via `XService.method(…)` (never detached).
- Method naming (`arkyvree/method-names`): services use `get`, `create`/`add`/`duplicate`, `update`/`set`/`mark`, `delete`/`remove`/`archive`/`unarchive`/`hardDelete`, or allowed domain actions in `lint/methodNames.mjs`; never `ById` or `My`.
- Session parameter is always `session: Session` (or `_session` if unused; `arkyvree/session-param`).
- Prefer individual parameters over payload objects. Paginated methods take `(…, where: { search?, orderBy?, orderDir? }, pagination: { limit, page })`.
- Never return `passwordDigest`: use `toSafeUser` (`server/services/authentication/accounts.ts`) and select public user columns (`id`, `username`, `emailAddress`) on joins.
- Soft-delete (`repo.archive()`, `deletedAt IS NOT NULL`) vs hard-delete (`repo.delete()`): see [persistence.md](./persistence.md).

## Repositories & Generic Storage

- Always use shared repository instances from `@/server/repositories/index.ts` (`arkyvree/repository-instances`), which wraps each with `withRequestCache`.
- Repositories accept `db: Db` via dependency injection. Queries live only in `server/repositories/` or `server/database/` (`arkyvree/queries-in-repositories`).
- One method per verb (`findOne`, `findMany`, `findPage`, `exists`/`has`, `count`, `create`, `update`, `delete`, `archive`, `markRead`, `lock`), taking a discriminated `where` union rather than `ByX`/`ForX`/`All` variants (`arkyvree/method-names`).
- Build conditions with `this.where([...])` and `this.branchWhere(keys, rest)` (throws if no union branch matches).
- Guard empty array filters before querying (`if (where.ids.length === 0) return []` / `undefined` / `this.paginated([], pagination)`; `arkyvree/empty-list-reads`) and skip empty bulk inserts.
- Return `undefined` (never `null`) when a row is missing (`arkyvree/no-null-reads`); convert to `null` in services when building JSON responses.
- Keep `pagination` as its own parameter; sort through `this.orderBy(column, direction)` and `this.pageOrder(keys)` ending on a unique tie-breaker (`id`; `arkyvree/order-through-repository`).
- COW view reads (`RawDataReader`, `CowDataReader`, `RulesetViews`) always apply deterministic ordering (`createdAt`, tie-broken by row key).
- Search uses `this.search(search, [columns])` (sentinel `false`, pass `|| undefined` to `and()`).
- `BaseRepository` provides `table`, `where`, `branchWhere`, `visibility`, `orderBy`, `lock`; optional capabilities are mixins in `server/repositories/concerns/`: `Paginates`, `Searches`, `GuardsStaleEdits`, `ChecksExistence`.
- Generic tables (`entityFieldsInRules`, `entityLinksInRules`, `rulesetFieldsInRules`, `rulesetLinksInRules`, `fieldsInCharacter`) are accessed only inside `server/repositories/` (`arkyvree/generic-rows`): use `StoredEntities` (`Entities`), `StoredLinks` (`EntityLinks`), `StoredCharacters` (`Characters`), `StoredCharacterLinks` (`CharacterLinks`), `CharacterAdvancements`, `Picks`, `RulesetEntities`, and `EntityReferences` (`ENTITY_REFERENCES` in `entityReferences.ts`). See [persistence.md](./persistence.md).
