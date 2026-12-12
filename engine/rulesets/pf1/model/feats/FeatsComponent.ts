import type { RulesetData } from "@/engine/core/view/index.ts";
import { FeatsComponentBase } from "@/engine/d20/model/index.ts";
import type { LoadedCharacterData } from "@/engine/rulesets/pf1/model/loading/DetailedCharacterDataLoader.ts";
import Pf1View from "@/engine/rulesets/pf1/view/Pf1View.ts";

/** A character's feats bound to this ruleset's feats view. */
export default class FeatsComponent extends FeatsComponentBase<LoadedCharacterData> {
  protected override allFeats(rulesetData: RulesetData) {
    return Pf1View.of(rulesetData).feats;
  }
}
