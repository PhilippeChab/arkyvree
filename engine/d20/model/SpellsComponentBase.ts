import { CharacterComponent } from "@/engine/core/character/index.ts";
import { OwnerValues } from "@/engine/core/fields/index.ts";
import type { OwnerFields } from "@/engine/core/module/index.ts";
import type { RulesetData, RulesetView, ViewLink } from "@/engine/core/view/index.ts";
import type { SpellListInfo } from "@/engine/d20/paths/SpellsPathsBase.ts";
import { formatFieldValues } from "@/shared/customization/fields.ts";
import { stripSeparators } from "@/shared/text.ts";

interface SpellsData<S, D> {
  [key: string]: SpellEntry<S, D> | SpellGroupEntry<D> | Record<string, { known: boolean }> | SpellGroupsNamespace<D>;
}

type SpellGroupEntry<D> = Record<string, Record<string, { dc: D }>>;

type SpellGroupsNamespace<D> = Record<string, SpellGroupEntry<D>>;

/** A spell entry stored on `SpellsComponentBase`: its row, listed text fields, and per-class DCs. */
export interface SpellEntry<S, D> {
  dc?: Record<string, D>;
  fields: Record<string, string[]>;
  spell: S;
}

/** What `SpellsComponentBase` reads from the character's `SpellGroupingsComponent`. */
export interface SpellGroupingsSource<D> {
  getDcs(): Record<string, Record<string, D>>;
  getSpellGroupings(): Record<string, Record<string, Record<string, D>>>;
}

/**
 * Shared spells component base for d20 rulesets: tracks spell entries, per-list known flags, per-class DCs, and
 * school/descriptor DC groupings under `groups`.
 */
export default abstract class SpellsComponentBase<
  Data extends { spells: readonly { entity: S; viaId: string }[] },
  S extends { fields: OwnerFields; id: string; name: string },
  Dc,
> extends CharacterComponent<Data> {
  constructor(private readonly spellGroupings: SpellGroupingsSource<Dc>) {
    super();
  }

  /** Filters a spell's fields to those listed on its character entry (`kindWide`). */
  static listedFieldsWith(spell: { fields: OwnerFields }, listed: ReadonlySet<string>): OwnerFields {
    return Object.fromEntries(Object.entries(spell.fields).filter(([field]) => listed.has(field)));
  }

  /** Reads a spell's listed fields as string lists. */
  static textsWith(spell: { fields: OwnerFields }, listed: ReadonlySet<string>): Record<string, string[]> {
    const fields = SpellsComponentBase.listedFieldsWith(spell, listed);
    return Object.fromEntries(
      Object.keys(fields).map((field) => [field, OwnerValues.valuesOf(fields, field).map(String)]),
    );
  }

  /** Builds a virtual (modifier-granted) held spell entry when `spell` appears on `aptitudeId`'s list. */
  static toVirtualSpellWith<S extends { id: string }>(
    spell: S,
    aptitudeId: string,
    abilityDcName: string | null,
    rulesetData: RulesetData,
    listLinks: readonly Pick<ViewLink, "tier" | "toId">[],
    saveName: string | null,
  ) {
    const link = listLinks.find((list) => list.toId === aptitudeId);
    if (!link) return undefined;
    return {
      abilityDcName,
      entity: spell,
      free: true as const,
      given: true as const,
      modifiers: rulesetData.modifiersBySource.get(spell.id) ?? [],
      requirements: rulesetData.requirementsByEntity.get(spell.id) ?? [],
      saveName,
      spellLevel: link.tier,
      step: "spells" as const,
      viaId: aptitudeId,
      virtual: true as const,
    };
  }

  private readonly spells: SpellsData<S, Dc> = {};

  /** The set of `kindWide` spell field keys listed on a character's spell entries. */
  protected abstract readonly listedFieldKeys: ReadonlySet<string>;

  /** All spells visible in the ruleset view. */
  protected abstract allSpells(rulesetData: RulesetData): readonly S[];

  /** The `listedIn` links for a spell in the ruleset view. */
  protected abstract listLinksOf(rulesetData: RulesetData, spellId: string): readonly Pick<ViewLink, "tier" | "toId">[];

  /** Declared option order for formatting a spell field's values, if any. */
  protected abstract optionsOf(field: string): readonly string[] | null;

  /** The ruleset's spell lists metadata (`SpellLists.of`). */
  protected abstract spellListsOf(rulesetData: RulesetData): SpellListInfo;

  /** Converts a spell list aptitude name to its short spell-possession slug. */
  protected abstract toPossessionSlug(listName: string): string;

  /** Initializes spell entries, per-list known flags, DCs, empty DC placeholders, and groupings. */
  override initialize({ spells }: Pick<Data, "spells">, { rulesetData }: RulesetView) {
    this.addSpellEntries(spells.map(({ entity }) => entity));

    const { featListIds, spellSlugByAptitudeId } = this.spellListsOf(rulesetData);
    const aptitudeIdToSlug = new Map([...spellSlugByAptitudeId].filter(([aptitudeId]) => !featListIds.has(aptitudeId)));

    for (const spell of this.allSpells(rulesetData)) {
      const spellSlug = stripSeparators(spell.name);
      for (const link of this.listLinksOf(rulesetData, spell.id)) {
        if (link.tier == null) continue;
        const aptSlug = aptitudeIdToSlug.get(link.toId);
        if (!aptSlug) continue;

        if (!this.spells[spellSlug]) this.spells[spellSlug] = {} as Record<string, { known: boolean }>;

        (this.spells[spellSlug] as Record<string, { known: boolean }>)[aptSlug] = { known: false };
      }
    }

    for (const { entity, viaId } of spells) {
      const aptSlug = aptitudeIdToSlug.get(viaId);
      if (!aptSlug) continue;

      const spellEntry = this.spells[stripSeparators(entity.name)] as Record<string, { known: boolean }> | undefined;
      if (spellEntry?.[aptSlug]) spellEntry[aptSlug].known = true;
    }

    this.holdDcs();
    this.seedEmptyDcs(rulesetData);
    this.holdGroupings();
  }

  /** Copies each spell's per-class DCs from `spellGroupings` onto its entry. */
  private holdDcs(): void {
    for (const [slug, dcs] of Object.entries(this.spellGroupings.getDcs())) {
      const entry = this.spells[slug] as SpellEntry<S, Dc> | undefined;
      if (!entry) continue;
      for (const [aptitudeSlug, dc] of Object.entries(dcs)) (entry.dc ??= {})[aptitudeSlug] = dc;
    }
  }

  /** Copies spell DC groupings under `spells.groups`. */
  private holdGroupings(): void {
    const groupings = this.spellGroupings.getSpellGroupings();
    if (Object.keys(groupings).length === 0) return;
    const namespace: SpellGroupsNamespace<Dc> = {};
    for (const [key, group] of Object.entries(groupings)) {
      const wrapped: SpellGroupEntry<Dc> = {};
      for (const [spellKey, dcs] of Object.entries(group))
        wrapped[spellKey] = Object.fromEntries(Object.entries(dcs).map(([klass, dc]) => [klass, { dc }]));

      namespace[key] = wrapped;
    }
    this.spells.groups = namespace;
  }

  /** Ensures every leveled spell has an empty `dc` object so uncast spell DC targets resolve cleanly. */
  private seedEmptyDcs(rulesetData: RulesetData): void {
    for (const spell of this.allSpells(rulesetData)) {
      if (!this.listLinksOf(rulesetData, spell.id).some((link) => link.tier != null)) continue;
      const entry: { dc?: Record<string, Dc> } = (this.spells[stripSeparators(spell.name)] ??= {});
      entry.dc ??= {};
    }
  }

  /** Adds or refreshes spell entries with their listed text fields while preserving known flags and DCs. */
  addSpellEntries(spells: S[]) {
    for (const spell of spells) {
      const fields = SpellsComponentBase.textsWith(spell, this.listedFieldKeys);
      const slug = stripSeparators(spell.name);
      this.spells[slug] = { ...this.spells[slug], spell, fields };
    }
  }

  /** Returns spell entries with formatted string fields for sheet rendering. */
  getFlatSpells(): Record<string, Omit<SpellEntry<S, Dc>, "fields"> & { fields: Record<string, string> }> {
    const result: Record<string, Omit<SpellEntry<S, Dc>, "fields"> & { fields: Record<string, string> }> = {};
    for (const [key, value] of Object.entries(this.spells)) {
      if ("spell" in value) {
        const entry = value as SpellEntry<S, Dc>;
        result[key] = {
          ...entry,
          fields: formatFieldValues(entry.fields, (field) => this.optionsOf(field)),
        };
      }
    }
    return result;
  }

  getSpell(name: string) {
    return this.spells[stripSeparators(name)] as SpellEntry<S, Dc> | undefined;
  }

  /** Looks up a spell's `known` flag on a list by name or slug. */
  getSpellEntry(spellName: string, listName: string): { known: boolean } | undefined {
    const entry = this.spells[stripSeparators(spellName)] as Record<string, { known: boolean }> | undefined;
    return entry?.[this.toPossessionSlug(listName)];
  }

  getSpells(): SpellsData<S, Dc> {
    return this.spells;
  }

  /** Re-syncs DCs and groupings after additional spells become known during spellcasting setup. */
  readGroupings(): void {
    this.holdDcs();
    this.holdGroupings();
  }
}
