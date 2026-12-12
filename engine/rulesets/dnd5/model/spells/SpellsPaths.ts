import type { PathCategory } from "@/engine/core/paths/PathCategory.ts";
import type { RulesetData } from "@/engine/core/view/index.ts";
import SpellsPathsBase, { type SpellGroupingField } from "@/engine/d20/paths/SpellsPathsBase.ts";
import type { Dnd5Components } from "@/engine/rulesets/dnd5/model/CharacterComponents.ts";
import SpellLists from "@/engine/rulesets/dnd5/rules/SpellLists.ts";
import Dnd5View from "@/engine/rulesets/dnd5/view/Dnd5View.ts";
import { SPELL_SCHOOL } from "@/vocabulary/dnd5/fields/index.ts";

import SpellsComponent from "./SpellsComponent.ts";

const GROUPING_FIELDS: readonly SpellGroupingField[] = [{ field: SPELL_SCHOOL, label: "school" }];

/** The spells' target paths: each spell's DC, possession and fields. */
export default class SpellsPaths extends SpellsPathsBase implements PathCategory<Dnd5Components> {
  protected override readonly groupingFields = GROUPING_FIELDS;

  protected override aptitudesOf(rulesetData: RulesetData) {
    return Dnd5View.of(rulesetData).aptitudes;
  }

  protected override spellListsOf(rulesetData: RulesetData) {
    return SpellLists.of(rulesetData);
  }

  protected override spellsOf(rulesetData: RulesetData) {
    const view = Dnd5View.of(rulesetData);
    return view.spells.map((spell) => ({
      listedFields: Object.keys(SpellsComponent.listedFieldsOf(spell)),
      lists: view.listLinksOf(spell.id),
      name: spell.name,
    }));
  }

  protected override toPossessionSlug(name: string, keyOf?: (text: string) => string) {
    return SpellLists.toSpellPossessionSlug(name, keyOf);
  }
}
