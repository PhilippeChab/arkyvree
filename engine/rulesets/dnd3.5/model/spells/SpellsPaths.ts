import type { PathCategory } from "@/engine/core/paths/PathCategory.ts";
import type { RulesetData } from "@/engine/core/view/index.ts";
import SpellsPathsBase, { type SpellGroupingField } from "@/engine/d20/paths/SpellsPathsBase.ts";
import type { Dnd35Components } from "@/engine/rulesets/dnd3.5/model/CharacterComponents.ts";
import SpellLists from "@/engine/rulesets/dnd3.5/rules/SpellLists.ts";
import Dnd35View from "@/engine/rulesets/dnd3.5/view/Dnd35View.ts";
import { SPELL_DESCRIPTOR, SPELL_SCHOOL } from "@/vocabulary/dnd3.5/fields/index.ts";

import SpellsComponent from "./SpellsComponent.ts";

const GROUPING_FIELDS: readonly SpellGroupingField[] = [
  { field: SPELL_SCHOOL, label: "school" },
  { field: SPELL_DESCRIPTOR, label: "descriptor" },
];

/** The spells' target paths: each spell's DC, possession and fields. */
export default class SpellsPaths extends SpellsPathsBase implements PathCategory<Dnd35Components> {
  protected override readonly groupingFields = GROUPING_FIELDS;

  protected override aptitudesOf(rulesetData: RulesetData) {
    return Dnd35View.of(rulesetData).aptitudes;
  }

  protected override spellListsOf(rulesetData: RulesetData) {
    return SpellLists.of(rulesetData);
  }

  protected override spellsOf(rulesetData: RulesetData) {
    const view = Dnd35View.of(rulesetData);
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
