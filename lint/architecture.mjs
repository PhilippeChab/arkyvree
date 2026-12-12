/**
 * The architecture, as rules: what each root folder and each layer inside it may import, where queries are built, and
 * how a folder is entered.
 *
 * - `root-folders`: each root folder is a box with one role, which imports its own modules, the shared surfaces (the
 *   engine through its front door, `shared/`, `vocabulary/`) and the infrastructure (`lib/`, `emails/`, `drizzle/`) its
 *   role reads, and reaches another domain box (the client, the server, the content, the codegen, the database) only
 *   by an edge its table declares, with its reason: the client takes the server's types (its API's), the codegen
 *   writes in the content's builders and reads the core rules' hand-written feats, the database's seeders and runner
 *   read the content's builders and packages, a ruleset's test characters' seeding its test data, writing through the
 *   server (edges `from` one folder of its box, a ruleset's). The client reads no ruleset's vocabulary: what it shows of it,
 *   the engine describes. The tests and the scripts, which run the boxes, import anything; a root folder the table
 *   doesn't declare imports nothing (`ROOT_FOLDERS`).
 * - `layers`: inside a box, a layer imports only what's below it (database < repositories < copy-on-write's views < its
 *   writes < services < jobs < routers; the middlewares sit on the repositories, beside the services). The cache,
 *   memoization only, imports none of the repositories, copy-on-write or the engine. The engine's machinery
 *   (`engine/core/`) sits below the rulesets that run on it (`engine/rulesets/`). A ruleset's content
 *   (`content/<ruleset>/`): its builders (what it's written with) below its hand-written data and its generated books,
 *   which its packages gather.
 * - `engine-front-door`: code outside `engine/` enters it through `engine/index.ts`, `Engine` and its handles' types,
 *   as the client enters the server through its API; a ruleset's seeders and codegen (a folder of its name in
 *   `database/seeders/` or `codegen/`) take its rows' types from its module's entry too (`engine/rulesets/dnd3.5/index.ts`,
 *   types alone); a test may reach any of its modules.
 * - `one-engine-op`: a service's or a job's action (a method, a function) asks the engine one operation, which answers
 *   it whole: what it plans, it describes, and what it checks, it refuses. A second one is a rule the server composes.
 *   An operation is a verb-named method reached through `Engine`'s handles
 *   (`Engine.for(scope).entities("skills").planCreate`); a noun-named one hands out a handle (`character(input)`,
 *   `entities("skills")`). What the modules declare is none
 *   (`Engine.forRules(baseRules).storage().isPlayerKind(kind)`).
 * - `opaque-view`: the server holds a ruleset's view only as the scope it hands the engine's operations: of its
 *   `rulesetData`, it reads the copy-on-write data alone (`rulesetData.cow`), which its writes go by. Copy-on-write's
 *   views build the view (`server/cow/views/`).
 * - `queries-in-repositories`: a query is built in `server/repositories/` or `server/database/` (what talks to Postgres
 *   itself: the job queue, a channel's notifications, its health), nowhere else in the server. A transaction's handle
 *   is named `tx`, the name it knows a query by.
 * - `generic-rows`: the generic tables' raw rows (an entity's fields and links, a ruleset's, a character's fields) are read
 *   and written in `server/repositories/` alone, where the generic repositories (`server/repositories/stored/`) give
 *   them their meaning by what each module declares: everything else reads a kind's rows, a join's, fields.
 * - `folder-index`: code outside a folder that has an `index.ts` imports it through that index (the service folders,
 *   `cow/`, `policies/`, the client's component folders; code outside a client component folder enters it at its
 *   outermost index, never a subfolder's). Files within the folder import each other directly, and a test may reach a
 *   folder's own modules (a pure module's unit test).
 * - `ruleset-folders`: a ruleset is a folder of `engine/rulesets/`, and a folder of its name, in any tree, is its own
 *   (`content/<ruleset>/`, `codegen/<ruleset>/`, `database/seeders/<ruleset>/`, `vocabulary/<ruleset>/`, the
 *   tests'): a ruleset's code imports none of another's, and what every ruleset runs on
 *   (`engine/core/`, `content/core/`, `codegen/core/`, `database/seeders/core/`, the content's runner,
 *   `database/packages/`, the scripts, the dev and test seeds among them, the server, `shared/`, `lib/`) names none of
 *   them: the runner and the scripts reach a ruleset's packages, seeder and test characters through the content's
 *   registry alone (`CONTENT_REGISTRY`: `RULESET_CONTENT`, keyed by base rules). The client holds no ruleset's code:
 *   what it shows of a ruleset, the engine describes (its sheet's blocks, its forms, its words), so it has no folder of
 *   a ruleset's name and imports none of a ruleset's folders.
 * - `vocabulary-data`: a ruleset's vocabulary (`vocabulary/<ruleset>/`) is data: its lists, labels, tables and bounds,
 *   never a rule. It declares no function or class, and holds none in a constant (a callback in a constant's value,
 *   `SPELL_LEVELS.map((level) => …)`, builds the data): a rule is the engine's, which the client reads from a response.
 * - `re-exports`: an `index.ts` that re-exports is a folder's entry, which only re-exports what the folder offers,
 *   from the modules themselves (`export { x } from "./x.ts"`): its own code goes in a module named for it. Any other
 *   module (an `index.ts` that re-exports nothing too: a route folder's routes) exports what it declares, never another
 *   module's: code that needs that imports it from where it's defined.
 *
 * Plain JS: oxlint loads its plugins without a TypeScript step.
 */

import fs from "node:fs";
import path from "node:path";

import { onImports, targetOf } from "./imports.mjs";
import { isVerbName } from "./methodNames.mjs";
import { isInRepo, repoPath, rootOf, rulesetsOf } from "./paths.mjs";

/** The server's layers above its repositories. */
const ABOVE_REPOSITORIES = [
  "server/cache/",
  "server/cow/",
  "server/services/",
  "server/jobs/",
  "server/middlewares/",
  "server/routers/",
];

/** The server's layers whose functions are actions: each asks the engine one operation (`one-engine-op`). */
const ACTION_LAYERS = ["server/services/", "server/jobs/"];
/** What a box that runs the others imports: anything. */
const ANYTHING = "anything";
/** The client's component folders, which code outside enters at their outermost index */
const CLIENT_COMPONENTS = "client/src/components/";
/**
 * The content's registry: each base rules' packages, seeder and test characters (`RULESET_CONTENT`), the one way the
 * runner and the dev and test seeds reach a ruleset's content and seeder.
 */
const CONTENT_REGISTRY = "database/packages/registry.ts";
/**
 * The engine's handles whose answers are what the modules declare, no operation over the data an action read, each by
 * the path it's reached by: a base rules' storage's (`Engine.forRules(baseRules).storage().isPlayerKind(kind)`,
 * `ownerOf(type)`), every module's (`Engine.storages()`) and the rules' (`Engine.rules().restorableKinds()`,
 * `describeNotFound(baseRules, type)`).
 */
const ENGINE_DECLARATIONS = [["forRules", "storage"], ["rules"], ["storages"]];
/**
 * The calls on the engine that hand out a handle, though a verb could start their name: the entry's own (`for`,
 * `forRules`) and a base rules' copy-on-write (`Engine.forRules(baseRules).copyOnWrite()`).
 */
const ENGINE_HANDLES = new Set(["copyOnWrite", "for", "forRules"]);

/** What a folder's entry with code of its own is told. */
const ENTRY_ONLY_RE_EXPORTS =
  'A folder\'s index.ts only re-exports what the folder offers (`export { x } from "./x.ts"`): its own code goes in a ' +
  "module named for it.";

const FUNCTION_TYPES = new Set(["ArrowFunctionExpression", "FunctionDeclaration", "FunctionExpression"]);

/** The values that are a function or a class, which a vocabulary's constant never holds. */
const FUNCTION_VALUES = new Set(["ArrowFunctionExpression", "ClassExpression", "FunctionExpression"]);

/** The generic tables' raw rows, as the schema names them: what only `server/repositories/` reads (`generic-rows`). */
const GENERIC_ROWS = new Set([
  "entityFieldsInRules",
  "entityLinksInRules",
  "fieldsInCharacter",
  "rulesetFieldsInRules",
  "rulesetLinksInRules",
]);

const indexCache = new Map();
/**
 * The trees whose folders are entered through their `index.ts`: the server's, but its routers (a route folder's
 * `index.ts` is its routes, not its folder's entry), the engine's, and the client's components.
 */
const INDEXED_TREES = ["server/", "engine/", CLIENT_COMPONENTS];
/** Each layer inside a box, and what it must not import: the server's, the content's and the engine's. */
const LAYERS = [
  { layer: "server/database/", deny: ["server/repositories/", ...ABOVE_REPOSITORIES] },
  { layer: "server/repositories/", deny: ABOVE_REPOSITORIES },
  // The cache is memoization only: it knows nothing of what it keeps
  {
    layer: "server/cache/",
    deny: [
      "server/repositories/",
      "server/cow/",
      "server/services/",
      "server/jobs/",
      "server/middlewares/",
      "server/routers/",
      "engine/",
    ],
  },
  // Copy-on-write's read side (a ruleset's view, read and memoized) sits below its write side
  { layer: "server/cow/views/", deny: ["server/cow/writes/"] },
  {
    layer: "server/cow/",
    deny: ["server/services/", "server/jobs/", "server/middlewares/", "server/routers/"],
  },
  { layer: "server/services/", deny: ["server/jobs/", "server/middlewares/", "server/routers/"] },
  { layer: "server/jobs/", deny: ["server/middlewares/", "server/routers/"] },
  { layer: "server/middlewares/", deny: ["server/services/", "server/jobs/", "server/routers/"] },
  // A ruleset's builders, what its content is written with, import nothing written in them
  {
    layer: "content/*/builders/",
    deny: ["content/*/data/", "content/*/generated/", "content/*/packages/", "content/*/testData/"],
  },
  // Its hand-written data, which the codegen reads, reads nothing the codegen writes
  { layer: "content/*/data/", deny: ["content/*/generated/", "content/*/packages/"] },
  // No generated file wraps hand-written content: a package gathers both
  { layer: "content/*/generated/", deny: ["content/*/data/", "content/*/packages/"] },
  // The engine's core is what every ruleset runs on: it names none of them or any ruleset family
  { layer: "engine/core/", deny: ["engine/d20/", "engine/rulesets/"] },
  // The d20 family kit sits above core and below the d20 rulesets that opt into it
  { layer: "engine/d20/", deny: ["engine/rulesets/"] },
];

/** What a module that exports another module's is told. */
const MODULE_EXPORTS_ITS_OWN =
  "A module exports what it declares, never another module's: code that needs that imports it from where it's defined.";

/** Where a query may be built: the repositories, and the database layer (what talks to Postgres itself). */
const QUERY_HOMES = ["server/repositories/", "server/database/"];

const QUERY_METHODS = new Set(["select", "selectDistinct", "insert", "update", "delete", "execute"]);

/**
 * What reaches a ruleset's content and seeder through the content's registry alone (`CONTENT_REGISTRY`, which is its
 * own): the content's runner, and the scripts, the dev and test data's seeds among them (`scripts/db/seeds/`).
 */
const REGISTRY_READERS = ["database/packages/", "scripts/"];

/**
 * The repo's root folders, each a box with one role (`root-folders`), and what each imports beside its own modules:
 * the shared surfaces its role reads (the engine, through its front door, `engine-front-door`; `shared/`;
 * `vocabulary/`), the infrastructure (`lib/`, `emails/`, `drizzle/`; the schema's types alone for what writes nothing),
 * and its declared edges into another domain box, each with its reason (`why`). The tests and the scripts, which run
 * the boxes, import anything, and so do the root's own files, the tools' configs (`""`). A root folder the table doesn't
 * declare imports nothing: a new box is declared here first.
 */
const ROOT_FOLDERS = {
  "": { role: "the tools' configs", imports: ANYTHING },
  client: {
    role: "the app's pages, which call the server's API",
    imports: [
      { to: "shared/" },
      { to: "engine/", types: true },
      { to: "drizzle/", types: true },
      {
        to: "server/",
        types: true,
        why: "the API's types: the client calls the server through Hono's typed client, and bundles none of its code",
      },
    ],
  },
  codegen: {
    role: "the parser, which reads the books and writes the content's generated code",
    imports: [
      { to: "engine/" },
      { to: "shared/" },
      { to: "vocabulary/" },
      { to: "lib/" },
      {
        to: "content/*/builders/",
        why: "the code it writes is the content's: written in its builders, typed by their seed types",
      },
      {
        to: "content/*/data/feats/coreFeats.ts",
        why: "a book's aptitudes gather its hand-written feats' too: the core rules' feats no reference lists",
      },
    ],
  },
  content: { role: "each ruleset's content, data", imports: [{ to: "shared/" }, { to: "vocabulary/" }] },
  database: {
    role: "the content's packages' runner and seeders, which write the content into the database",
    imports: [
      { to: "engine/" },
      { to: "shared/" },
      { to: "vocabulary/" },
      { to: "lib/" },
      { to: "drizzle/" },
      { to: "content/*/builders/", why: "a seeder writes the content's seed types, with its builders" },
      { to: "content/*/packages/", why: "the runner applies the packages, and a seeder writes what one gathers" },
      {
        to: "server/repositories/stored/",
        why: "a seeder writes an entity's rows, its joins and its fields as the server does: the generic tables, by what each module declares",
      },
      {
        from: "database/packages/nameBindings.ts",
        to: "server/cow/index.ts",
        why: "the rules a package writes get what their names mean, read in their rulesets' views, as a save's do",
      },
      {
        from: "database/seeders/*/characters/",
        to: "content/*/testData/",
        why: "a ruleset's test characters' seeding writes its test data",
      },
      {
        from: "database/seeders/*/characters/",
        to: "server/",
        why: "a ruleset's test characters are seeded through the server's character writes, as the app makes them",
      },
      {
        from: "database/seeders/*/characters/",
        to: "scripts/db/seeds/users.ts",
        why: "a ruleset's test characters are the seed user's",
      },
    ],
  },
  drizzle: {
    role:
      "the database's schema, what a query runs on, and the order rulesets lock in (RULESET_LOCK_ORDER), which the " +
      "server's writes and the packages' runner share",
    imports: [],
  },
  emails: { role: "the emails' templates", imports: [] },
  engine: {
    role: "the rules, which compute over the data they're given",
    imports: [{ to: "shared/" }, { to: "vocabulary/" }, { to: "lib/" }, { to: "drizzle/", types: true }],
  },
  lib: { role: "the mixins", imports: [] },
  lint: { role: "the repo's lint rules", imports: [] },
  public: { role: "the static files the app serves", imports: [] },
  scripts: { role: "the scripts, which run the boxes", imports: ANYTHING },
  server: {
    role: "the API, which stores and transports",
    imports: [
      { to: "engine/" },
      { to: "shared/" },
      { to: "vocabulary/" },
      { to: "lib/" },
      { to: "emails/" },
      { to: "drizzle/" },
    ],
  },
  shared: { role: "what the client, the server and the database share", imports: [{ to: "drizzle/", types: true }] },
  tests: { role: "the tests, which run the boxes", imports: ANYTHING },
  vocabulary: {
    role: "each ruleset's vocabulary, data",
    imports: [{ to: "shared/" }, { to: "drizzle/", types: true }],
  },
};

/** The trees whose ruleset folders take their ruleset's rows' types from its module's entry: its seeders, its codegen. */
const RULESET_DOORS = ["database/seeders/", "codegen/"];

/** drizzle's set operators, which build a query: imported only where one is built (`QUERY_HOMES`). */
const SET_OPERATORS = new Set(["union", "unionAll", "intersect", "intersectAll", "except", "exceptAll"]);

/** What every ruleset runs on, which names none of them: the core's folders, the registry's readers, the server and what it shares. */
const SHARED_HOMES = [
  "engine/core/",
  "engine/d20/",
  "content/core/",
  "codegen/core/",
  "database/seeders/core/",
  ...REGISTRY_READERS,
  "server/",
  "shared/",
  "lib/",
];

/** The modules `one-engine-op` read, by path. */
const sourceCache = new Map();

const UNINDEXED_TREES = ["server/routers/"];

/** What only retypes an expression: `x!`, `x as T`, `x satisfies T`, `(x)`. */
const VIEW_WRAPPERS = new Set([
  "ParenthesizedExpression",
  "TSAsExpression",
  "TSNonNullExpression",
  "TSSatisfiesExpression",
]);

/**
 * The action a call is made in: the method of a class it's in (a concern's too), or the outermost function around it,
 * its callbacks included. None at a module's top.
 */
function actionOf(node) {
  let action = null;
  for (let current = node.parent; current; current = current.parent) {
    if (current.type === "MethodDefinition" || current.type === "PropertyDefinition") return current;
    if (FUNCTION_TYPES.has(current.type)) action = current;
  }
  return action;
}

/**
 * Whether a module of the server's actions asks the engine when its function `name` runs: the module that declares it
 * (an index's re-export followed) imports `Engine` from `engine/index.ts`, and reaches it past what the modules declare
 * (`ENGINE_DECLARATIONS`).
 */
function asksEngine(target, name) {
  const source = readSource(target);
  if (source === undefined) return false;
  const reExport = [...source.matchAll(/export \{([^}]*)\} from "([^"]+)"/g)].find((match) =>
    match[1].split(",").some(
      (part) =>
        part
          .trim()
          .split(/\s+as\s+/)
          .pop() === name,
    ),
  );
  if (reExport) return asksEngine(targetOf(target, reExport[2]), name);
  const entry = source.match(/import \{[^}]*(?<!type )\bEngine\b(?:\s+as\s+(\w+))?[^}]*\} from "@\/engine\/index\.ts"/);
  if (!entry) return false;
  // Past its import, the entry under the name it's imported as, but where it reads what the modules declare
  // (`Engine.forRules(baseRules).storage()`, `Engine.storages()`): each call of a path, its arguments nested once, a
  // call on a line of its own
  const declarations = ENGINE_DECLARATIONS.map((path) =>
    path.map((name) => String.raw`\s*\.${name}\(`).join(String.raw`(?:[^()]|\([^()]*\))*\)`),
  ).join("|");
  return new RegExp(`\\b${entry[1] ?? "Engine"}\\b(?!${declarations})`).test(source.replace(entry[0], ""));
}

function createEngineFrontDoor(context) {
  const file = repoPath(context.filename);
  // The engine's own modules import each other; a test may reach any of them
  if (file.startsWith("engine/") || file.startsWith("tests/")) return {};
  // A ruleset's seeders and codegen take its rows' types from its module's entry
  const ruleset = RULESET_DOORS.some((tree) => file.startsWith(tree))
    ? rulesetOf(file, rulesetsOf(rootOf(context.filename)))
    : undefined;
  const entry = ruleset && `engine/rulesets/${ruleset}/index.ts`;
  const message =
    "Code outside engine/ enters it through engine/index.ts, `Engine` and its handles' types, as the client enters " +
    `the server through its API${entry ? `; a ruleset's own seeders and codegen take its rows' types from ${entry}` : ""}.`;
  return onImports((node, spec, typesOnly) => {
    const target = targetOf(file, spec);
    // `@/engine` resolves to its index too, which the rules that read the front door's imports name it by
    if (!(target === "engine" || target?.startsWith("engine/")) || target === "engine/index.ts") return;
    if (typesOnly && target === entry) return;
    context.report({ node, message });
  });
}

function createFolderIndex(context) {
  const root = rootOf(context.filename);
  const file = repoPath(context.filename);
  // The server, the engine and the client hold to it. A test, a seeder, the codegen and a script may reach a folder's
  // own modules: the engine's, though, only through its entry (`engine-front-door`).
  if (!/^(server|engine|client)\//.test(file)) return {};
  return onImports((node, spec) => {
    const target = targetOf(file, spec);
    if (!target) return;
    const tree = INDEXED_TREES.find((t) => target.startsWith(t));
    if (!tree || UNINDEXED_TREES.some((t) => target.startsWith(t))) return;
    // The nearest folder that has an index, from the target's own (a directory import) up: the one it's entered
    // through.
    const isDirectory = !/\.[a-z]+$/.test(target);
    let folder = null;
    for (
      let dir = isDirectory ? target : path.posix.dirname(target);
      dir.length >= tree.length - 1 && dir.startsWith(tree.slice(0, -1));
      dir = path.posix.dirname(dir)
    ) {
      if (dir === tree.slice(0, -1)) break;
      if (hasIndex(path.join(root, dir))) {
        folder = dir;
        break;
      }
    }
    if (!folder || file.startsWith(folder + "/")) return;
    // Code outside a client component folder (`components/characters/`) enters it at its outermost index: a
    // subfolder's index is an entry for the folder's own files, never for the code outside it
    const area = tree + target.slice(tree.length).split("/")[0];
    const top = area;
    for (
      let dir = path.posix.dirname(folder);
      tree === CLIENT_COMPONENTS && !file.startsWith(area + "/") && (dir + "/").startsWith(top + "/");
      dir = path.posix.dirname(dir)
    )
      if (hasIndex(path.join(root, dir))) folder = dir;
    const index = isDirectory
      ? target === folder
      : path.posix.basename(target).replace(/\.tsx?$/, "") === "index" && path.posix.dirname(target) === folder;
    if (!index) {
      context.report({
        node,
        message: `Import ${folder}/ through its index.ts: code outside a folder enters it there.`,
      });
    }
  });
}

function createGenericRows(context) {
  const file = repoPath(context.filename);
  if (["server/repositories/", "drizzle/", "tests/"].some((home) => file.startsWith(home))) return {};
  return {
    ImportDeclaration(node) {
      if (node.source.value !== "@/drizzle/schema.ts") return;
      for (const specifier of node.specifiers) {
        if (specifier.type === "ImportSpecifier" && GENERIC_ROWS.has(specifier.imported.name)) {
          context.report({
            node: specifier,
            message:
              `${specifier.imported.name} is a generic table's raw rows, which only server/repositories/ reads: ` +
              "read a kind's rows, a join's or fields through their repository (server/repositories/stored/).",
          });
        }
      }
    },
  };
}

function createLayers(context) {
  const file = repoPath(context.filename);
  const rules = LAYERS.map((rule) => ({ rule, layer: layerPrefixOf(file, rule.layer) })).filter(({ layer }) => layer);
  if (!rules.length) return {};
  return onImports((node, spec) => {
    const target = targetOf(file, spec);
    if (!target) return;
    for (const { rule, layer } of rules) {
      const pattern = rule.deny.find((d) => layerPrefixOf(target, d));
      if (!pattern) continue;
      context.report({
        node,
        message: `${layer} doesn't import from ${layerPrefixOf(target, pattern)}: a layer imports what's below it.`,
      });
      return;
    }
  });
}

function createOneEngineOp(context) {
  const file = repoPath(context.filename);
  if (!ACTION_LAYERS.some((layer) => file.startsWith(layer))) return {};
  // The engine's entry under the names the file imports it by, the handles it keeps (by the path they were reached
  // by), what else asks the engine (another action's function or service), and what each action calls
  const engines = new Set();
  const handles = new Map();
  const askers = new Set();
  const functions = new Map();
  const callsByAction = new Map();
  const record = (action, call) => {
    if (!callsByAction.has(action)) callsByAction.set(action, []);
    callsByAction.get(action).push(call);
  };
  // The path an expression reaches the engine by (`for.characters.planLanguages`), or none off the engine
  const pathOf = (node) => {
    if (node.type === "Identifier") return engines.has(node.name) ? [] : handles.get(node.name);
    if (node.type === "CallExpression") return pathOf(node.callee);
    if (VIEW_WRAPPERS.has(node.type)) return pathOf(node.expression);
    if (node.type !== "MemberExpression" || node.computed) return undefined;
    const base = pathOf(node.object);
    return base && [...base, node.property.name];
  };
  return {
    ImportDeclaration(node) {
      if (node.importKind === "type") return;
      const target = targetOf(file, node.source.value);
      const values = node.specifiers.filter((specifier) => specifier.importKind !== "type");
      if (target === "engine/index.ts") {
        for (const specifier of values) {
          if (specifier.type === "ImportSpecifier" && specifier.imported.name === "Engine")
            engines.add(specifier.local.name);
        }
        return;
      }
      if (!target || !ACTION_LAYERS.some((layer) => target.startsWith(layer))) return;
      for (const specifier of values) {
        const name = specifier.type === "ImportSpecifier" ? specifier.imported.name : "default";
        if (specifier.type !== "ImportNamespaceSpecifier" && asksEngine(target, name)) askers.add(specifier.local.name);
      }
    },
    VariableDeclarator(node) {
      // A handle the file keeps (`const advancements = Engine.for(scope).character(input).advancements()`), or the
      // entry itself
      if (node.id.type !== "Identifier" || !node.init) return;
      const path = pathOf(node.init);
      if (path && !isOperation(path)) handles.set(node.id.name, path);
    },
    Identifier(node) {
      // Another action's function or service, called or handed on
      const { parent } = node;
      if (!askers.has(node.name) || parent.type.startsWith("Import")) return;
      if (parent.type === "MemberExpression" && parent.property === node && !parent.computed) return;
      const action = actionOf(node);
      if (action) record(action, { op: node.name });
    },
    FunctionDeclaration(node) {
      const top = node.parent.type === "Program" || node.parent.parent?.type === "Program";
      if (top && node.id) functions.set(node.id.name, node);
    },
    CallExpression(node) {
      const action = actionOf(node);
      const { callee } = node;
      if (!action) return;
      const path = pathOf(callee);
      if (path && isOperation(path)) record(action, { op: path.join(".") });
      if (callee.type === "Identifier" && !askers.has(callee.name)) record(action, { fn: callee.name });
      if (callee.type !== "MemberExpression" || callee.computed) return;
      if (callee.object.type === "ThisExpression" && action.type !== "FunctionDeclaration")
        record(action, { method: callee.property.name, of: action.parent });
    },
    "Program:exit"() {
      const reached = new Map();
      const reach = (action, seen = new Set()) => {
        if (reached.has(action)) return reached.get(action);
        const asked = new Set();
        if (seen.has(action)) return asked;
        seen.add(action);
        for (const call of callsByAction.get(action) ?? []) {
          if (call.op) asked.add(call.op);
          const callee = call.fn ? functions.get(call.fn) : call.method && methodOf(call.of, call.method);
          if (callee) for (const op of reach(callee, seen)) asked.add(op);
        }
        reached.set(action, asked);
        return asked;
      };
      for (const action of new Set([...callsByAction.keys(), ...functions.values()])) {
        const asked = reach(action);
        if (asked.size < 2) continue;
        context.report({
          node: action,
          message:
            `An action asks the engine one operation, which answers it whole; this one asks ${[...asked].join(", ")}: ` +
            "give the engine an operation for the action.",
        });
      }
    },
  };
}

function createOpaqueView(context) {
  const file = repoPath(context.filename);
  if (!file.startsWith("server/") || file.startsWith("server/cow/views/")) return {};
  const message =
    "The server hands a ruleset's view to the engine's operations as its scope, and reads none of it but its " +
    "copy-on-write data (`rulesetData.cow`): what the view answers, an operation of the engine answers.";
  // A read of the view: its copy-on-write data, or a pattern that takes that alone (`{ rulesetData: { cow } }`)
  const check = (node) => {
    const outer = unwrapped(node);
    const { parent } = outer;
    const readsCow =
      parent.type === "MemberExpression" &&
      parent.object === outer &&
      !parent.computed &&
      parent.property.name === "cow";
    if (!readsCow) context.report({ node, message });
  };
  // Copy-on-write's views' class, under whatever name the file imports it by
  const views = new Set(["RulesetViews"]);
  return {
    CallExpression(node) {
      // The view itself, which the scope gives the server
      const { callee } = node;
      if (callee.type === "MemberExpression" && !callee.computed && callee.property.name === "getData")
        if (callee.object.type === "Identifier" && views.has(callee.object.name)) context.report({ node, message });
    },
    ImportSpecifier(node) {
      if (node.imported.name === "RulesetViews") views.add(node.local.name);
    },
    Identifier(node) {
      if (node.name === "rulesetData" && isRead(node)) check(node);
    },
    MemberExpression(node) {
      const named = node.computed ? node.property.value : node.property.name;
      if (named === "rulesetData") check(node);
    },
    Property(node) {
      // `{ rulesetData: view } = scope`, `{ rulesetData: { feats } } = scope`: the view under another name, or read
      if (node.parent.type !== "ObjectPattern" || node.computed || node.key.name !== "rulesetData") return;
      const { value } = node;
      if (value.type === "Identifier" && value.name === "rulesetData") return;
      const takesCow =
        value.type === "ObjectPattern" &&
        value.properties.every((p) => p.type === "Property" && !p.computed && p.key.name === "cow");
      if (!takesCow) context.report({ node, message });
    },
  };
}

function createQueriesInRepositories(context) {
  const file = repoPath(context.filename);
  if (!file.startsWith("server/") || QUERY_HOMES.some((h) => file.startsWith(h))) return {};
  const message = "A query is built in a repository (server/repositories/): call its method instead.";
  return {
    // db.select(…), tx.update(…), db.execute(…)
    CallExpression(node) {
      const callee = node.callee;
      if (
        callee.type === "MemberExpression" &&
        callee.object.type === "Identifier" &&
        ["db", "tx"].includes(callee.object.name) &&
        QUERY_METHODS.has(callee.property.name)
      )
        context.report({ node, message });
    },
    // db.query.someTable.findMany(…)
    MemberExpression(node) {
      if (
        node.object.type === "Identifier" &&
        ["db", "tx"].includes(node.object.name) &&
        node.property.name === "query" &&
        node.parent?.type === "MemberExpression"
      )
        context.report({ node, message });
    },
    // withTransaction((tx) => …), db.transaction((tx) => …): the handle this rule knows is `tx`.
    "CallExpression:exit"(node) {
      const callee = node.callee;
      const opensTransaction =
        (callee.type === "Identifier" && callee.name === "withTransaction") ||
        (callee.type === "MemberExpression" && callee.property.name === "transaction");
      const handler = node.arguments.find(
        (a) => a.type === "ArrowFunctionExpression" || a.type === "FunctionExpression",
      );
      const handle = handler?.params[0];
      if (opensTransaction && handle && !(handle.type === "Identifier" && handle.name === "tx")) {
        context.report({
          node: handle,
          message: "A transaction's handle is named `tx`: the query rule knows queries by it.",
        });
      }
    },
    // unionAll and the other set operators
    ImportDeclaration(node) {
      if (!String(node.source.value).startsWith("drizzle-orm")) return;
      for (const s of node.specifiers ?? [])
        if (s.type === "ImportSpecifier" && SET_OPERATORS.has(s.imported.name)) context.report({ node: s, message });
    },
  };
}

function createReExports(context) {
  const isIndex = /(^|\/)index\.tsx?$/.test(repoPath(context.filename));
  return {
    Program(program) {
      const imported = new Set(
        program.body
          .filter((s) => s.type === "ImportDeclaration")
          .flatMap((s) => s.specifiers.map((sp) => sp.local.name)),
      );
      const reExporting = program.body.filter((s) => reExports(s, imported));
      // An index that re-exports is its folder's entry: it re-exports from the modules themselves, and holds nothing else
      if (isIndex && reExporting.length > 0) {
        for (const statement of program.body.filter((s) => !reExportsFrom(s)))
          context.report({ node: statement, message: ENTRY_ONLY_RE_EXPORTS });

        return;
      }
      for (const statement of reExporting) context.report({ node: statement, message: MODULE_EXPORTS_ITS_OWN });
    },
  };
}

function createRootFolders(context) {
  // A file outside the repo (a generation's copy in a test's own folder) is in none of its boxes
  if (!isInRepo(context.filename)) return {};
  const file = repoPath(context.filename);
  const root = file.includes("/") ? file.split("/")[0] : "";
  const box = Object.hasOwn(ROOT_FOLDERS, root) ? ROOT_FOLDERS[root] : undefined;
  if (!box) {
    const message =
      `${root}/ is a root folder lint/architecture.mjs's ROOT_FOLDERS doesn't declare: a new box is declared there, ` +
      "with its role and what it imports.";
    return { Program: (node) => context.report({ node, message }) };
  }
  if (box.imports === ANYTHING) return {};
  return onImports((node, spec, types) => {
    const target = targetOf(file, spec);
    if (!target || target.split("/")[0] === root) return;
    // An edge `from` a folder or a module of the box is its alone, a ruleset's where it says `*`, never the core's
    const isFrom = (from) =>
      isNamedBy(file, from) && !(from.includes("*") && isNamedBy(file, from.replace("*", "core")));
    const named = box.imports.filter(({ from, to }) => (!from || isFrom(from)) && isNamedBy(target, to));
    if (named.some((entry) => !entry.types || types)) return;
    if (named.length > 0) {
      context.report({
        node,
        message: `${root}/ imports ${named[0].to} for its types alone (lint/architecture.mjs \`ROOT_FOLDERS\`).`,
      });
      return;
    }
    const imports =
      box.imports
        .filter(({ from }) => !from)
        .map(({ to }) => to)
        .join(", ") || "nothing of the repo";
    context.report({
      node,
      message:
        `${root}/ is ${box.role}: it imports ${imports} beside its own modules, never ${target}. A box reaches ` +
        "another only by an edge lint/architecture.mjs's ROOT_FOLDERS declares, with its reason; what several " +
        "share belongs on a shared surface it imports (the engine, shared/; vocabulary/, which the client reads as " +
        "the engine describes it).",
    });
  });
}

function createRulesetFolders(context) {
  const file = repoPath(context.filename);
  const rulesets = rulesetsOf(rootOf(context.filename));
  const ruleset = rulesetOf(file, rulesets);
  const home =
    ruleset || file === CONTENT_REGISTRY ? undefined : SHARED_HOMES.find((prefix) => file.startsWith(prefix));
  const client = file.startsWith("client/");
  if (!ruleset && !home && !client) return {};
  const imports = onImports((node, spec) => {
    const target = targetOf(file, spec);
    // A client's import of a ruleset's vocabulary is root-folders' to refuse, from any of its folders: it reads none
    if (file.startsWith("client/") && target?.startsWith("vocabulary/")) return;
    const other = target && rulesetOf(target, rulesets);
    // A client file in a ruleset's folder is reported once, as a whole; its imports of another ruleset's beside it
    if (client && other && other !== ruleset) {
      context.report({
        node,
        message: `The client imports none of ${other}'s code: what it shows of a ruleset, the engine describes.`,
      });
    } else if (home && other) {
      context.report({
        node,
        message:
          `${home} is what every ruleset runs on: it imports none of ${other}'s folders` +
          (REGISTRY_READERS.includes(home)
            ? `, and reaches a ruleset's packages, seeder and test characters through ${CONTENT_REGISTRY} ` +
              "(`RULESET_CONTENT`, keyed by base rules)."
            : "."),
      });
    } else if (ruleset && other && other !== ruleset) {
      context.report({
        node,
        message:
          `${ruleset}'s code imports none of ${other}'s: a ruleset's folders are its own, and what rulesets share ` +
          "is core's (engine/core/, content/core/, codegen/core/, database/seeders/core/).",
      });
    }
  });
  // A client module in a ruleset's folder is that ruleset's code, which the client holds none of
  if (!(client && ruleset)) return imports;
  return {
    ...imports,
    Program(node) {
      context.report({
        node,
        message:
          `The client holds no ruleset's code: ${file} is ${ruleset}'s. What it shows of a ruleset, the engine ` +
          "describes (its sheet's blocks, its forms, its words).",
      });
    },
  };
}

function createVocabularyData(context) {
  if (!repoPath(context.filename).startsWith("vocabulary/")) return {};
  const message =
    "A ruleset's vocabulary is data (its lists, labels, tables and bounds): no function or class, which is a rule, " +
    "the engine's, whose result the client reads from a response.";
  const report = (node) => context.report({ node, message });
  return {
    ClassDeclaration: report,
    FunctionDeclaration: report,
    // A constant holding a function or a class is one; a callback in its value builds the data
    VariableDeclarator(node) {
      if (FUNCTION_VALUES.has(node.init?.type)) report(node);
    },
  };
}

function hasIndex(dir) {
  if (!indexCache.has(dir)) indexCache.set(dir, fs.existsSync(`${dir}/index.ts`) || fs.existsSync(`${dir}/index.tsx`));

  return indexCache.get(dir);
}

/**
 * Whether an import's target is what an entry of `ROOT_FOLDERS` names: a folder's module (a `*` segment standing for
 * any folder, a ruleset's: `content/<ruleset>/builders/`), or a module.
 */
function isNamedBy(target, pattern) {
  const source = pattern
    .split("*")
    .map((part) => part.replaceAll(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join("[^/]+");
  return pattern.endsWith("/") ? new RegExp(`^${source}`).test(`${target}/`) : new RegExp(`^${source}$`).test(target);
}

/**
 * Whether a call on the engine reached by `path` is an operation: its method named for a verb (`planLanguages`,
 * `planCreate`), past those that hand out a handle (`ENGINE_HANDLES`: `Engine.forRules(baseRules).copyOnWrite()`); a
 * noun's hands out a handle (`character`, `skills`). What the modules declare (`ENGINE_DECLARATIONS`:
 * `Engine.forRules(baseRules).storage().isPlayerKind(kind)`) is no operation.
 */
function isOperation(path) {
  const method = path.at(-1);
  if (method === undefined) return false;
  if (ENGINE_DECLARATIONS.some((declaration) => declaration.every((name, at) => path[at] === name))) return false;
  return !ENGINE_HANDLES.has(method) && isVerbName(method);
}

/**
 * Whether an identifier named `rulesetData` is read: not a binding a declaration or a pattern makes under its own name
 * (`const { rulesetData } = scope`), nor a key, nor a type's.
 */
function isRead(node) {
  const { parent } = node;
  if (parent.type === "MemberExpression") return parent.object === node;
  if (parent.type === "Property") return parent.parent.type === "ObjectExpression" && parent.value === node;
  if (parent.type === "VariableDeclarator") return parent.init === node;
  if (VIEW_WRAPPERS.has(parent.type)) return true;
  return !parent.type.startsWith("TS") && !FUNCTION_TYPES.has(parent.type);
}

/**
 * The prefix of `file` a layer's pattern matches, if any: the pattern itself, or, for a pattern with a `*` segment
 * standing for any ruleset's folder (a ruleset's data), the folder `file` is in (`content/dnd3.5/data/`).
 */
function layerPrefixOf(file, pattern) {
  if (!pattern.includes("*")) return file.startsWith(pattern) ? pattern : undefined;
  const segments = file.split("/");
  const parts = pattern.split("/").filter(Boolean);
  if (segments.length <= parts.length) return undefined;
  const matched = parts.every((part, i) => part === "*" || part === segments[i]);
  return matched ? `${segments.slice(0, parts.length).join("/")}/` : undefined;
}

/** A class's method `name`, among the members of its body: a method, or a field holding a function. */
function methodOf(classBody, name) {
  return classBody.body.find(
    (member) =>
      (member.type === "MethodDefinition" || member.type === "PropertyDefinition") &&
      !member.computed &&
      member.key.name === name,
  );
}

/** A module's source, as the repo has it: none for one it doesn't. */
function readSource(target) {
  if (!sourceCache.has(target))
    sourceCache.set(target, fs.existsSync(target) ? fs.readFileSync(target, "utf8") : undefined);
  return sourceCache.get(target);
}

/** Whether a statement exports another module's: from it (`export … from`), or through what the file imports. */
function reExports(statement, imported) {
  if (statement.type === "ExportAllDeclaration") return true;
  // `export default x`, of what the file imports, is another module's too
  if (statement.type === "ExportDefaultDeclaration") return imported.has(statement.declaration.name);
  if (statement.type !== "ExportNamedDeclaration" || statement.declaration) return false;
  return Boolean(statement.source) || statement.specifiers.some((s) => imported.has(s.local.name));
}

/** Whether a statement re-exports straight from the module that declares it: `export { x } from "./x.ts"`. */
function reExportsFrom(statement) {
  return (
    statement.type === "ExportAllDeclaration" || (statement.type === "ExportNamedDeclaration" && !!statement.source)
  );
}

/** The ruleset a path's code is: the first of its folders a ruleset is named for, none for code every ruleset shares. */
function rulesetOf(file, rulesets) {
  return file
    .split("/")
    .slice(0, -1)
    .find((folder) => rulesets.has(folder));
}

/** What an expression of the view is, past what only retypes it (`rulesetData!`, `rulesetData as X`, parentheses). */
function unwrapped(node) {
  let outer = node;
  while (VIEW_WRAPPERS.has(outer.parent.type)) outer = outer.parent;
  return outer;
}

export default {
  "engine-front-door": { meta: { type: "problem" }, create: createEngineFrontDoor },
  "one-engine-op": { meta: { type: "problem" }, create: createOneEngineOp },
  "opaque-view": { meta: { type: "problem" }, create: createOpaqueView },
  layers: { meta: { type: "problem" }, create: createLayers },
  "generic-rows": { meta: { type: "problem" }, create: createGenericRows },
  "queries-in-repositories": { meta: { type: "problem" }, create: createQueriesInRepositories },
  "folder-index": { meta: { type: "problem" }, create: createFolderIndex },
  "re-exports": { meta: { type: "problem" }, create: createReExports },
  "root-folders": { meta: { type: "problem" }, create: createRootFolders },
  "ruleset-folders": { meta: { type: "problem" }, create: createRulesetFolders },
  "vocabulary-data": { meta: { type: "problem" }, create: createVocabularyData },
};
