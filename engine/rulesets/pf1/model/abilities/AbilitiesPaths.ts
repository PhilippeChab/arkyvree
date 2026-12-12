import type { PathCategory } from "@/engine/core/paths/PathCategory.ts";
import type { RulesetData } from "@/engine/core/view/index.ts";
import AbilitiesPathsBase from "@/engine/d20/paths/AbilitiesPathsBase.ts";
import type { Pf1Components } from "@/engine/rulesets/pf1/model/CharacterComponents.ts";
import Pf1View from "@/engine/rulesets/pf1/view/Pf1View.ts";

/** The abilities' target paths: each ability's score and modifier. */
export default class AbilitiesPaths extends AbilitiesPathsBase implements PathCategory<Pf1Components> {
  protected override abilitiesOf(rulesetData: RulesetData) {
    return Pf1View.of(rulesetData).abilities;
  }
}
