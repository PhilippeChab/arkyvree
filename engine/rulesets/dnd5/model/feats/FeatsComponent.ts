import type { RulesetData } from "@/engine/core/view/index.ts";
import { FeatsComponentBase } from "@/engine/d20/model/index.ts";
import type { LoadedCharacterData } from "@/engine/rulesets/dnd5/model/loading/DetailedCharacterDataLoader.ts";
import Dnd5View from "@/engine/rulesets/dnd5/view/Dnd5View.ts";

/** A character's feats bound to this ruleset's feats view. */
export default class FeatsComponent extends FeatsComponentBase<LoadedCharacterData> {
  protected override allFeats(rulesetData: RulesetData) {
    return Dnd5View.of(rulesetData).feats;
  }
}
