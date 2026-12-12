import type { PathCategory } from "@/engine/core/paths/PathCategory.ts";
import type { RulesetData } from "@/engine/core/view/index.ts";
import AbilitiesPathsBase from "@/engine/d20/paths/AbilitiesPathsBase.ts";
import type { Dnd35Components } from "@/engine/rulesets/dnd3.5/model/CharacterComponents.ts";
import Dnd35View from "@/engine/rulesets/dnd3.5/view/Dnd35View.ts";

/** The abilities' target paths: each ability's score and modifier. */
export default class AbilitiesPaths extends AbilitiesPathsBase implements PathCategory<Dnd35Components> {
  protected override abilitiesOf(rulesetData: RulesetData) {
    return Dnd35View.of(rulesetData).abilities;
  }
}
