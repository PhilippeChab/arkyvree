# Testing Reference

Deep reference for the test suite's structure, transaction semantics, E2E setup, selector conventions, and shared test helpers. For the quick checklist and lint rules, see [AGENTS.md](../AGENTS.md).

## Running Tests

- Full backend/unit suite: `bun run test`
- Changed tests relative to parent branch: `bun run test:changed`
- E2E suite: `bun run test:e2e` (builds the client and runs one server on `E2E_PORT` `8010` against a dedicated `<name>_e2e_<port>` DB cloned from `<name>_e2e` by `bun run test:db:reset`, plus the fake object storage server on `E2E_STORAGE_PORT` five ports up). Pass `--workers N` to override concurrency; `E2E_SKIP_BUILD=1` reuses the last build; `E2E_COVERAGE=1` outputs coverage to `coverage/e2e`.

## Test Placement & Layout (`arkyvree/test-placement`)

- A test for a single module sits at its mirror path (`tests/services/campaigns/invites/CampaignInvitesService.test.ts` → `server/services/campaigns/invites/CampaignInvitesService.ts`).
- A cross-module behavior test sits in its area's folder (`tests/services/rulesets/dnd3.5/EntityServices.test.ts`, `SiblingSemantics.test.ts`).
- Any test reading a ruleset's content, seeded rows, module, or words lives inside a folder named for that ruleset (`tests/services/rulesets/dnd3.5/…`, `tests/e2e/journeys/dnd3.5/…`). Core machinery tests use synthetic rows and name no ruleset.
- Test folders:
  - Backend: `tests/routers/` (including `v1/`, `mcp/`, `oauth/`), `tests/services/`, `tests/engine/`, `tests/cache/`, `tests/cow/`, `tests/repositories/`, `tests/database/`, `tests/seeds/`, `tests/codegen/` (`core/` + per-ruleset `tools/` and `fixtures/`), `tests/jobs/`, `tests/middlewares/`, `tests/emails/`, `tests/shared/`, `tests/vocabulary/`, `tests/scripts/`, `tests/lint/`, `tests/emailAddress.test.ts`, `tests/environment.test.ts`.
  - Client: `tests/client/` (pure client logic that needs no browser).
  - E2E & fixtures: `tests/e2e/`, `tests/fixtures/` (Playwright setup/teardown/auth fixtures, PDF bundle check fixture, timeout tests).
  - Preloaded setup (`bunfig.toml`): `tests/env.ts` (`NODE_ENV=test`), `tests/setup.ts` (per-test transaction rollback and fake storage). Test-only behavior reads `isTest()` from `server/environment.ts`, never the database name.

## Transaction & Cache Semantics

- Each backend test runs in its own rolled-back transaction (`tests/setup.ts`); post-rollback work on its connection is refused, and outside a test `db` is read-only (`tests/setup.test.ts`).
- Nested `withTransaction` / `db.transaction` calls become savepoints on the single test connection, so tests do not catch cross-connection visibility bugs.
- Await queries and service calls sequentially on `db`, never in `Promise.all` (`arkyvree/writes-in-transactions`): concurrent savepoints share a name and a rollback in one undoes the other. Only dedicated concurrency tests (request/ruleset cache in-flight dedup) launch concurrent calls.
- The ruleset cache outlives transaction rollback. Write test rows into a fork (`createSeededTestRuleset`), not a seeded ruleset; if a test must write into a seeded ruleset, call `invalidateSeededRuleset(rulesetId)` afterwards.
- CRUD, ownership, and COW for all ruleset entities are tested once in `tests/services/rulesets/dnd3.5/EntityServices.test.ts`; per-entity tests cover only behavior specific to that entity.
- Start child processes in tests asynchronously (`Bun.spawn`, awaiting `exited`), never `Bun.spawnSync` or sync `node:child_process` calls, which can hang `bun test --parallel` workers.

## Error & Matcher Conventions (`arkyvree/test-conventions`, `arkyvree/awaited-expects`)

- No skipped tests or mocks: `.skip`, `.only`, `.todo`, `.fixme`, `.if`, `.skipIf`, `mock`, and `spyOn` are forbidden.
- Compare errors whole so both class and message are verified: `.rejects.toEqual(new ConflictError("…"))`, or `expect(thrownBy(check)).toEqual(new ConflictError("…"))` (`tests/support/errors.ts`). `toThrow(new XError(…))` ignores error class and `toMatchObject(error)` ignores non-enumerable `message`, so both are refused. Use `toThrow(ConflictError)` for class-only checks, `toThrow("…")` for substring checks, `expectRefusedWith(call, status)` for HTTP status, or `toMatchObject({ code, message })` with explicit fields.
- `await` a `bun:test` `expect(…)` through `.resolves` / `.rejects`, which returns a promise since Bun 1.5: unawaited, the test carries on while the promise runs, and its failure lands after the test passed. Never `await` any other `bun:test` matcher, which is synchronous. Playwright's web-first `expect` in `tests/e2e/` keeps its `await`.

## E2E Conventions & Selector Gotchas

- Setup goes through the API (`signIn`, `forkCoreRuleset`, `createCharacter`, `createCampaign`, `apiOf(page)`): journeys click only through what they test.
- Select by role and accessible name, never `data-testid` (stripped from MUI in production builds).
- Every E2E file imports `test` from `tests/e2e/fixtures.ts` and `expect` from `@playwright/test`.
- **Playwright project mapping** (update `playwright.config.ts`'s `testMatch` if adding a new top-level directory):
  - `journeys/` → `journeys` project (signed-in tests using `ownerUser`/`inviteeUser`, `user` for self-mutating account tests, or `seedUser` for read-only seeded characters).
  - `auth/`, `navigation/unauthenticated-redirect.e2e.ts` → `guest` project (signed-out flows).
- **Selector gotchas**:
  - Heading-sized `Typography` declares `component` (`arkyvree/headings`): `component="h3"` matches `getByRole("heading")`, `component="p"` matches text selectors.
  - Scope dialog selectors to `[role="dialog"][aria-modal="true"]` or `page.getByRole("dialog", { name: "…" })`.
  - `ActionMenuItem` accessible name is its single label (`/^Fork$/`, `/^Delete Permanently$/`); two-line `<ListItemText primary secondary />` picker options match both lines (`/^Name\b/`).
  - Filter/sort options live in popup `<Menu>`s: click the "Filter"/"Sort" tooltip `IconButton` first, then the `MenuItem`.
  - Submit labels follow dialog wrappers: `CreateDialog` → "Create", `EditDialog` → "Update", `DeleteDialog` → "Delete"; custom/add dialogs use their own action text ("Fork Ruleset", "Add Player", etc.). Create titles are "Create New …" (with domain exceptions like "Add Player", "Create Requirement", "Fork Ruleset"); edit titles are "Edit …".
- See [e2e-coverage.md](./e2e-coverage.md) for coverage patterns and intentional exclusions.

## Shared Test Helpers

Shared helpers live in `tests/support/` and `tests/e2e/support/`, one module per topic, never `helpers.ts` (`arkyvree/no-helpers-modules`), with ruleset-specific helpers under `tests/support/<ruleset>/`.

### Backend & Engine (`tests/support/`)

- `seed.ts`: `getSeedCtx`, `findSeededCharacter`, `findSeededRuleset`, `uniqueId`, `NIL_UUID`
- `users.ts`: `makeSession`, `createTestUser`, `createUserWithSession`, `findVerificationCode`
- `rulesets.ts`: `createTestRuleset`, `createSeededTestRuleset`, `createSeededTestRulesetWithExtensions`, `invalidateSeededRuleset`
- `customizations.ts`: `findCustomizations`; `campaigns.ts`: `createTestCampaign`, `inviteToSlot`, `postCampaign`, `postCampaignInvite`; `contributors.ts`: `addRulesetContributor`, `addCharacterContributor`
- `characters.ts`: `notesOf`, `subsheetsOf`, `backdateLastChange`, `findLinks`, `findLastAdvancementId`
- `advancementPlans.ts`: `getPlanAnswer`, `getStepOptions`, `stepAnswerOf`
- `entityLinks.ts`: `linksOf`, `linkedId`; `ownerValues.ts`: `heldValues`, `findFormValues`, `viewValuesOf`, `writtenValues`, `writeFieldValues`, `writeValues`
- `printedPages.ts`: `textOf`; `composedViews.ts`: `composeView`, `rawRows`, `VIEW_SCHEMA`; `modules.ts`: `modulesWith`, `modulesWithCharacterFlagAndSet`, `CHARACTER_FLAG_AND_SET`
- `database.ts`: `insertRows`, `measure`, `runWhileLocked`, `runWhileCommitting`, `waitUntilBlocked`, `waitUntilWaiting`; `CommittedUsers.ts`: cross-connection committed users (`commit`, `add`, `runDuringDeletion`, `deleteAll`)
- `activities.ts`: `activityTypes`; `jobs.ts`: `queuedJobs`, `queuedPdfJobs`, `silentJobHelpers`; `files.ts`: `createExport`, `createTestAttachment`; `storage.ts`: fake storage; `errors.ts`: `thrownBy`; `generatedFiles.ts`: `filesOf`, `code`
- `api.ts` & `clients.ts`: `api`, `guestApi`, `createSignedInUser`, `createKeyedApi`, `signedInApi`, `apiAs`, `apiWithKey`, `expectOk`, `expectStatus`, `expectRefusedWith`
- `v1.ts`: `createFork`, `createFormCharacter`, `createBaseCharacter`, `findSeededBase`, `readRulesOf`, `findKind`, `planFirstAdvancement`, `findBaseRuleset`, `findCharacter`, `listEntities`, `findNumberTarget`, `keyedBase`, `keyedCharacter`
- `mcp.ts`: `connectMcp`, `callTool`, `callToolRefused`; `oauth.ts`: `createOAuthClient`, `TEST_REDIRECTS`, `createPkce`, `startSignIn`, `postOAuthForm`
- `dnd3.5/`: `items.ts`, `rawLists.ts`, `links.ts`, `rulesets.ts`, `customizations.ts`, `characters.ts` (`createTestCharacter`, `createCharacterAs`, `postCharacter`, `buildCharacter`, `buildAs`, `sheetOf`), `levels.ts`, `siblingCopies.ts`, `levelFixtures.ts`, `levelPlans.ts`, `pcgenFiles.ts`, `scrapedPages.ts`, `classTables.ts`
- `pf1/` & `dnd5/`: `seed.ts`, `characters.ts`, `levels.ts`, `levelPlans.ts`, `scrapedPages.ts` (PF1), `references.ts` (5e)
- `tests/seeds/<ruleset>/`: `seededRows.ts`, `freshSeed.ts`

### E2E (`tests/e2e/support/`)

- `signIn.ts`: `signIn`, `signedInPage`, `submitSignIn`, `openContext`
- `characters.ts`, `campaigns.ts`, `rulesets.ts`, `contributors.ts`, `users.ts`, `database.ts`, `emails.ts`, `notifications.ts`, `api.ts` (`apiOf(page)`)
- `page.ts`: `uniqueName`, `openActionsMenu`, `filterList`, `apiResponse`
- `dnd3.5/`: `characters.ts`, `rulesets.ts`, `levelUp.ts`
- Seeded user credentials: `TEST_USERS` in `tests/fixtures/auth.fixture.ts`
