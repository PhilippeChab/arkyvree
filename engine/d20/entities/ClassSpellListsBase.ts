import type { z } from "zod";

import type { EntityForm } from "@/engine/core/fields/index.ts";
import type {
  EntityEditPlan,
  ListCreatePlan,
  ListEntriesPlan,
  MadeEntity,
  PlanOwner,
} from "@/engine/core/module/index.ts";
import RulesError from "@/engine/core/RulesError.ts";
import { type KindRows, RequestIds, type RulesetView, type ViewEntity } from "@/engine/core/view/index.ts";

/** A list spells are added to: its id, its name, and the aptitude a first add makes for it (`made`, at that id). */
interface AddedList {
  id: string;
  made?: MadeEntity;
  name: string;
}

/** A spell's place on a list: the list (`toId`, an aptitude) and its level there (`tier`). */
interface Listing {
  tier: number | null;
  toId: string;
}

/** What `ClassSpellListsBase` reads from a class's table to resolve its spell lists. */
export interface ClassSpellTable {
  describeOwnList(): { id: string | null; name: string };
  describeSpellLists(): readonly { id: string; name: string }[];
  holdsFeats(id: string): boolean;
}

/**
 * Shared planner for adding spells to a class's spell lists, creating the class's own spell list, and removing spells
 * from a class's spell list across rulesets.
 */
export default abstract class ClassSpellListsBase<V extends KindRows<V> & { spells: ViewEntity }, K extends PlanOwner> {
  constructor(
    protected readonly view: RulesetView,
    protected readonly klass: K,
    protected readonly table: ClassSpellTable,
  ) {}

  /** Validator for a spell level tier in this ruleset. */
  protected abstract readonly spellLevel: z.ZodType<number>;

  /** Looks up a spell in the ruleset's view by id. */
  protected abstract findSpell(spellId: string): V["spells"] | undefined;

  /** The composed list links (`listedIn`) to preserve when editing a spell's list memberships. */
  protected abstract listLinksOf(spellId: string): readonly { tier: number | null; toId: string }[];

  /** Plans a spell edit through the ruleset's `SpellEntity`. */
  protected abstract planSpellEdit(spellId: string, form: EntityForm): EntityEditPlan<PlanOwner>;

  /** One of the class's spell lists (`listId`), as its table gives it: refused as not found if absent. */
  private findList(listId: string): AddedList {
    const id = this.view.rulesetData.canonicalize(listId);
    const list = this.table.describeSpellLists().find((each) => each.id === id);
    if (!list) throw new RulesError("not-found", `Spell list not found for ${this.klass.name}`);
    return list;
  }

  /** A spell's current list memberships resolved to canonical aptitude ids in the view. */
  private listingsOf(spell: V["spells"]): Listing[] {
    const { rulesetData } = this.view;
    const listings = new Map<string, Listing>();
    for (const { tier, toId } of this.listLinksOf(spell.id)) {
      const list = rulesetData.find("aptitudes", toId);
      if (list && !listings.has(list.id)) listings.set(list.id, { tier: tier ?? null, toId: list.id });
    }
    return [...listings.values()];
  }

  /** The class's own spell list, plus the aptitude to create if the ruleset does not hold one yet. */
  private ownList(): AddedList {
    const { klass, table } = this;
    const own = table.describeOwnList();
    if (own.id !== null && table.holdsFeats(own.id))
      throw new RulesError("conflict", `${own.name} is a feat pool, so it can't be ${klass.name}'s spell list`);
    const lists = table.describeSpellLists();
    if (lists.length > 0 && !lists.some((list) => list.id === own.id))
      throw new RulesError("conflict", `${klass.name} casts from other spell lists: add the spells to one of them`);
    if (own.id !== null) return { id: own.id, name: own.name };
    const id = crypto.randomUUID();
    const row = { description: "", id, name: own.name };
    return { id, made: { links: [], modifiers: [], requirements: [], row, type: "aptitudes" }, name: own.name };
  }

  /** Plans a spell edit updating its `listedIn` memberships, appending a newly created list if present. */
  private planListings(spell: V["spells"], listings: Listing[], made?: Listing) {
    const form = { description: spell.description, links: { listedIn: listings }, name: spell.name };
    const plan = this.planSpellEdit(spell.id, form);
    if (!made) return plan;
    const links = plan.links?.map((set) => (set.role === "listedIn" ? { ...set, links: [...set.links, made] } : set));
    return { ...plan, links };
  }

  /** Adding spells (`spellIds`) to one of the class's lists (`listId`; none: its own list) at `tier`. */
  planAdd(listId: string | undefined, spellIds: string[], tier: number | undefined): ListEntriesPlan {
    const list = listId === undefined ? this.ownList() : this.findList(listId);
    const level = RulesError.parse(this.spellLevel, tier, ["tier"]);
    const ids = new RequestIds<V>(this.view.rulesetData, "this ruleset");
    const spells = ids.resolveAll("spells", spellIds).map((id) => ids.find("spells", id));
    const listed = spells.find((spell) => this.listingsOf(spell).some((listing) => listing.toId === list.id));
    if (listed) throw new RulesError("conflict", `${listed.name} is already on ${list.name}`);
    return {
      activity: {
        entityName: this.klass.name,
        listName: list.name,
        rulesetId: this.view.ruleset.id,
        tier: level,
        toNames: spells.map((spell) => spell.name),
      },
      edits: spells.map((spell) => {
        const added = { tier: level, toId: list.id };
        return list.made
          ? this.planListings(spell, this.listingsOf(spell), added)
          : this.planListings(spell, [...this.listingsOf(spell), added]);
      }),
      listedType: "spells",
      owner: this.klass,
      writes: list.made ? { made: [list.made] } : undefined,
    };
  }

  /** Creating the class's own spell list when it does not exist yet and the class doesn't cast from other lists. */
  planOwnList(): ListCreatePlan {
    const own = this.table.describeOwnList();
    const lists = this.table.describeSpellLists();
    if (lists.length > 0 && !lists.some((list) => list.id === own.id)) {
      throw new RulesError(
        "conflict",
        `${this.klass.name} casts from other spell lists, so it has none of its own to make`,
      );
    }
    const list = this.ownList();
    if (!list.made) throw new RulesError("conflict", `${list.name} already exists`);
    return {
      activity: { entityName: list.name, rulesetId: this.view.ruleset.id },
      created: { id: list.id, name: list.name, type: "aptitudes" },
      writes: { made: [list.made] },
    };
  }

  /** Removing a spell (`spellId`) from one of the class's lists (`listId`). */
  planRemove(listId: string, spellId: string): ListEntriesPlan {
    const list = this.findList(listId);
    const spell = this.findSpell(spellId);
    if (!spell) throw this.view.rulesetData.notFound("spells", { where: "in this ruleset" });
    const listings = this.listingsOf(spell);
    const listing = listings.find(({ toId }) => toId === list.id);
    if (!listing) throw new RulesError("not-found", `${spell.name} is not on ${list.name}`);
    return {
      activity: {
        entityName: this.klass.name,
        listName: list.name,
        rulesetId: this.view.ruleset.id,
        tier: listing.tier,
        toId: spell.id,
        toName: spell.name,
      },
      edits: [
        this.planListings(
          spell,
          listings.filter(({ toId }) => toId !== list.id),
        ),
      ],
      listedType: "spells",
      owner: this.klass,
    };
  }
}
