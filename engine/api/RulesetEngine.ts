import { LegacyKeys, NameBinder, NameBindingReader } from "@/engine/core/bindings/index.ts";
import type {
  EntityAction,
  EntityLinks,
  EntityLists,
  EntityProgression,
  EntityTables,
  OwnedEntities,
} from "@/engine/core/entities/index.ts";
import type { CharacterInput, SettingsForm } from "@/engine/core/module/index.ts";
import RulesError from "@/engine/core/RulesError.ts";
import type { RulesetView } from "@/engine/core/view/index.ts";
import type { RulesetKind } from "@/shared/enums.ts";
import type { NameBinding } from "@/shared/relations.ts";

import CharacterEngine from "./CharacterEngine.ts";
import CharactersEngine from "./CharactersEngine.ts";
import ModifiersEngine from "./ModifiersEngine.ts";
import Modules, { type Accepted, type EntityKinds, type EntityType, type Module } from "./Modules.ts";
import RequirementsEngine from "./RequirementsEngine.ts";
import TargetPathsEngine from "./TargetPathsEngine.ts";

/**
 * A part of an entity a kind may have, by its method: the entities it owns, one of them by its id alone, the links it
 * edits, the lists its owned entities count on, its progression and its tables.
 */
type EntityPart = "describeOwned" | "links" | "lists" | "owned" | "progression" | "tables";

/**
 * What a kind (`T`, its rules) answers of a part (`P`), if it has it: none of a kind that hasn't, of each of a union.
 */
type PartOf<T, P extends EntityPart> = T extends Record<P, (id: string) => infer R> ? R : never;

/** What a progression's save sends, as each registered kind that has one takes it (a class's levels' forms…). */
export type ProgressionForm = Accepted<ReturnType<RulesetEngine["progression"]>["plan"]>[0];

/** What a refusal calls a part a kind has none of: "No links for races". */
const PART_WORDS: Readonly<Record<EntityPart, string>> = {
  describeOwned: "owned entities",
  links: "links",
  lists: "lists",
  owned: "owned entities",
  progression: "progression",
  tables: "tables",
};

/**
 * The engine bound to a ruleset's view (`Engine.for(scope)`): what its rules answer, by what they're about, each a
 * handle bound to it (a character's rows, an entity kind, an entity's customizations). Its module, which its base rules
 * pick, is read once.
 */
export default class RulesetEngine {
  constructor(private readonly view: RulesetView) {
    this.module = Modules.any(view.ruleset.baseRules);
  }

  private readonly module: Module;

  /**
   * A part of an entity of a kind (`type`, `ownerId`), by its method (`part`): refused as not found when its kind has
   * none of it ("No links for races").
   */
  private part<K extends EntityType, P extends EntityPart>(type: K, part: P, id: string): PartOf<EntityKinds[K], P> {
    const kind = this.entities(type) as unknown as Partial<Record<P, (id: string) => PartOf<EntityKinds[K], P>>>;
    const method = kind[part];
    if (typeof method !== "function") throw new RulesError("not-found", `No ${PART_WORDS[part]} for ${type}`);
    return method.call(kind, id);
  }

  /** A character of the ruleset, from its rows (`input`): its sheets, its inventory and its advancement flows. */
  character(input: CharacterInput) {
    return new CharacterEngine(this.view, this.module, input);
  }

  /** The ruleset's characters, read or new: what needs no character's rows. */
  characters() {
    return new CharactersEngine(this.view, this.module);
  }

  /**
   * Refuses publishing the ruleset as `kind` while it lacks what its rules make a character of: an extension, an add-on
   * to rulesets that have it, needs none.
   */
  checkPublishable(kind: RulesetKind) {
    this.module.ruleset.checkPublishable(this.view, kind);
  }

  /**
   * An owned entity by its id alone (`type`, its owner's kind; `ownedId`), as its page shows it, with its owner's name.
   */
  describeOwned<K extends EntityType>(type: K, ownedId: string) {
    return this.part(type, "describeOwned", ownedId);
  }

  /** The ruleset's Settings, its own fields (3.5's skill points' ability), as its chain composes them. */
  describeSettings() {
    return this.module.ruleset.describeSettings(this.view);
  }

  /**
   * An entity kind of the ruleset (`type`): one found by its id and described, a page of its rows opened
   * (`openList`), and what saving or deleting one writes, by its kind's rules. Opened for an action it may have none of
   * (`action`: an ability's create, a race's templates), refused as not found when it has none.
   */
  entities<K extends EntityType>(type: K, action?: EntityAction) {
    const kind = this.module.entities.of(this.view, type);
    if (action) kind.checkAction(action);
    return kind;
  }

  /**
   * The rows whose bindings no longer match their text (`rows`: modifiers or requirements, as stored, each with its
   * `bindings`), by id: one changed past its bindings, which a fill reads anew.
   */
  findStaleNameBindings(
    rows: { id: string; target: string | null; value: string | null }[],
    bindings: readonly NameBinding[],
  ): Set<string> {
    const byRow = Map.groupBy(bindings, (binding) => (binding.modifierId ?? binding.requirementId)!);
    const stale = rows.filter((row) =>
      (byRow.get(row.id) ?? []).some((binding) => NameBindingReader.isStale(row, binding, this.module.targetPaths)),
    );
    return new Set(stale.map((row) => row.id));
  }

  /** Whether any row carries a named path segment or a value-naming path that could bind once written rows are visible. */
  hasNameableRows(rows: { operator: string | null; target: string | null; value: string | null }[]) {
    const binder = new NameBinder(this.view.rulesetData, this.module.targetPaths);
    return rows.some((row) => binder.mightBind(row));
  }

  /**
   * An entity's links of the role its page edits one at a time (`type`, `ownerId`: a class's skills): refused for a
   * kind without.
   */
  links<K extends EntityType>(type: K, ownerId: string) {
    return this.part(type, "links", ownerId) as Extract<PartOf<EntityKinds[K], "links">, EntityLinks>;
  }

  /**
   * The lists an entity's owned entities count entities on (`type`, `ownerId`: a class's spell lists): refused for a
   * kind without.
   */
  lists<K extends EntityType>(type: K, ownerId: string) {
    return this.part(type, "lists", ownerId) as Extract<PartOf<EntityKinds[K], "lists">, EntityLists>;
  }

  /** An entity's modifiers (`entityType`, `entityId`). */
  modifiers(entityType: string, entityId: string) {
    return new ModifiersEngine(this.view, this.module, entityType, entityId);
  }

  /** The entities an entity owns (`type`, `ownerId`: a class's levels): refused for a kind that owns none. */
  owned<K extends EntityType>(type: K, ownerId: string) {
    return this.part(type, "owned", ownerId) as Extract<PartOf<EntityKinds[K], "owned">, OwnedEntities>;
  }

  /**
   * What the names in rows' paths mean in the ruleset's view (`rows`: modifiers or requirements, as stored), by the
   * row's id: what a fill keeps for the rows saved before their names were kept, each read by its text once more.
   */
  planNameBindings(rows: { id: string; operator: string | null; target: string | null; value: string | null }[]) {
    const binder = new NameBinder(this.view.rulesetData, this.module.targetPaths);
    return new Map(rows.map((row) => [row.id, binder.bind(row)]));
  }

  /**
   * The text of rows saved while a name's key left its accented Latin letters out (`rows`: modifiers or requirements, a
   * character's own modifiers, as stored, with their `bindings`), moved to the keys that read them as plain letters, in
   * the ruleset's view (`LegacyKeys`): each row whose text changes, the group bindings whose names follow it, the old
   * keys it leaves (several names had one, or several share its new key), and the names the new keys read as one.
   */
  planRekeyedNames(
    rows: { id: string; target: string | null; value: string | null }[],
    bindings: readonly NameBinding[],
  ) {
    return new LegacyKeys(this.view.rulesetData, this.module.targetPaths).plan(rows, bindings);
  }

  /**
   * A save of the ruleset's Settings (`body`: its fields and its links, by stored field and by role): checked, the
   * Settings it keeps, and the fields and links it writes.
   */
  planSettings(body: SettingsForm) {
    return this.module.ruleset.planSettings(this.view, body);
  }

  /** An entity's progression (`type`, `ownerId`: a class's levels at once): refused for a kind without one. */
  progression<K extends EntityType>(type: K, ownerId: string) {
    return this.part(type, "progression", ownerId) as Extract<PartOf<EntityKinds[K], "progression">, EntityProgression>;
  }

  /** An entity's requirements (`entityType`, `entityId`). */
  requirements(entityType: string, entityId: string) {
    return new RequirementsEngine(this.view, this.module, entityType, entityId);
  }

  /** An entity's tables (`type`, `ownerId`: a class's spells per day): refused for a kind without them. */
  tables<K extends EntityType>(type: K, ownerId: string) {
    return this.part(type, "tables", ownerId) as Extract<PartOf<EntityKinds[K], "tables">, EntityTables>;
  }

  /** The ruleset's target paths. */
  targetPaths() {
    return new TargetPathsEngine(this.view, this.module);
  }
}
