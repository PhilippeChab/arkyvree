import { Field } from "@/engine/core/fields/index.ts";
import type { OwnerFields } from "@/engine/core/module/index.ts";
import type { RulesetData } from "@/engine/core/view/index.ts";
import { SpellsComponentBase } from "@/engine/d20/model/index.ts";
import { SPELL_FIELDS } from "@/engine/rulesets/dnd3.5/entities/spells/fields.ts";
import type { LoadedCharacterData } from "@/engine/rulesets/dnd3.5/model/loading/DetailedCharacterDataLoader.ts";
import type { HeldSpell } from "@/engine/rulesets/dnd3.5/model/loading/loadedEntities.ts";
import SpellLists from "@/engine/rulesets/dnd3.5/rules/SpellLists.ts";
import Dnd35View from "@/engine/rulesets/dnd3.5/view/Dnd35View.ts";
import type { Spell } from "@/engine/rulesets/dnd3.5/view/rows.ts";

import type { SpellDc } from "./SpellGroupingsComponent.ts";

const LISTED: ReadonlySet<string> = new Set(
  Field.storedLeavesOf(SPELL_FIELDS.fields).flatMap((leaf) => (leaf.kindWide ? [leaf.field] : [])),
);

/** A character's spells bound to this ruleset's spell fields, spell lists, and view. */
export default class SpellsComponent extends SpellsComponentBase<LoadedCharacterData, Spell, SpellDc> {
  static listedFieldsOf(spell: Pick<Spell, "fields">): OwnerFields {
    return SpellsComponentBase.listedFieldsWith(spell, LISTED);
  }

  static saveNameOf(spell: Pick<Spell, "links">, rulesetData: RulesetData): string | null {
    const saveId = spell.links.resistedBy;
    return saveId ? (Dnd35View.of(rulesetData).savesById.get(saveId)?.name ?? null) : null;
  }

  static textsOf(spell: Pick<Spell, "fields">): Record<string, string[]> {
    return SpellsComponentBase.textsWith(spell, LISTED);
  }

  static toVirtualSpell(
    spell: Spell,
    aptitudeId: string,
    abilityDcName: string | null,
    rulesetData: RulesetData,
  ): HeldSpell | undefined {
    return SpellsComponentBase.toVirtualSpellWith(
      spell,
      aptitudeId,
      abilityDcName,
      rulesetData,
      Dnd35View.of(rulesetData).listLinksOf(spell.id),
      SpellsComponent.saveNameOf(spell, rulesetData),
    );
  }

  protected override readonly listedFieldKeys = LISTED;

  protected override allSpells(rulesetData: RulesetData) {
    return Dnd35View.of(rulesetData).spells;
  }

  protected override listLinksOf(rulesetData: RulesetData, spellId: string) {
    return Dnd35View.of(rulesetData).listLinksOf(spellId);
  }

  protected override optionsOf(field: string) {
    return SPELL_FIELDS.optionsOf(field);
  }

  protected override spellListsOf(rulesetData: RulesetData) {
    return SpellLists.of(rulesetData);
  }

  protected override toPossessionSlug(listName: string) {
    return SpellLists.toSpellPossessionSlug(listName);
  }
}
