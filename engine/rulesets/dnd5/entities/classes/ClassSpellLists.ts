/** A class's spell lists' spells: what adding spells to one of its lists, or removing one from it, writes. */

import { ClassSpellListsBase } from "@/engine/core/entities/index.ts";
import type { EntityForm } from "@/engine/core/fields/index.ts";
import SpellEntity from "@/engine/rulesets/dnd5/entities/spells/SpellEntity.ts";
import Dnd5View from "@/engine/rulesets/dnd5/view/Dnd5View.ts";
import type { Dnd5Kinds, Klass } from "@/engine/rulesets/dnd5/view/rows.ts";

/** Class spell-list mutation planner bound to this ruleset's spells view and `SpellEntity`. */
export default class ClassSpellLists extends ClassSpellListsBase<Dnd5Kinds, Klass> {
  protected override readonly spellLevel = SpellEntity.level;

  protected override findSpell(spellId: string) {
    return Dnd5View.of(this.view.rulesetData).spellsById.get(spellId);
  }

  protected override listLinksOf(spellId: string) {
    return Dnd5View.of(this.view.rulesetData).ownListLinksOf(spellId);
  }

  protected override planSpellEdit(spellId: string, form: EntityForm) {
    return new SpellEntity(this.view).planEdit(spellId, form);
  }
}
