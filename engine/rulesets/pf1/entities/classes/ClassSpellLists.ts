/** A class's spell lists' spells: what adding spells to one of its lists, or removing one from it, writes. */

import { ClassSpellListsBase } from "@/engine/core/entities/index.ts";
import type { EntityForm } from "@/engine/core/fields/index.ts";
import SpellEntity from "@/engine/rulesets/pf1/entities/spells/SpellEntity.ts";
import Pf1View from "@/engine/rulesets/pf1/view/Pf1View.ts";
import type { Klass, Pf1Kinds } from "@/engine/rulesets/pf1/view/rows.ts";

/** Class spell-list mutation planner bound to this ruleset's spells view and `SpellEntity`. */
export default class ClassSpellLists extends ClassSpellListsBase<Pf1Kinds, Klass> {
  protected override readonly spellLevel = SpellEntity.level;

  protected override findSpell(spellId: string) {
    return Pf1View.of(this.view.rulesetData).spellsById.get(spellId);
  }

  protected override listLinksOf(spellId: string) {
    return Pf1View.of(this.view.rulesetData).listLinksOf(spellId);
  }

  protected override planSpellEdit(spellId: string, form: EntityForm) {
    return new SpellEntity(this.view).planEdit(spellId, form);
  }
}
