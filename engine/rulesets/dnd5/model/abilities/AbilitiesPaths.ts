import type { PathCategory } from "@/engine/core/paths/PathCategory.ts";
import type { RulesetData } from "@/engine/core/view/index.ts";
import AbilitiesPathsBase from "@/engine/d20/paths/AbilitiesPathsBase.ts";
import type { Dnd5Components } from "@/engine/rulesets/dnd5/model/CharacterComponents.ts";
import Dnd5View from "@/engine/rulesets/dnd5/view/Dnd5View.ts";

/** The abilities' target paths: each ability's score and modifier. */
export default class AbilitiesPaths extends AbilitiesPathsBase implements PathCategory<Dnd5Components> {
  protected override abilitiesOf(rulesetData: RulesetData) {
    return Dnd5View.of(rulesetData).abilities;
  }
}
