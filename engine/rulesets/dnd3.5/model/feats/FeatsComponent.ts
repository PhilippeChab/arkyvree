import type { RulesetData } from "@/engine/core/view/index.ts";
import { FeatsComponentBase } from "@/engine/d20/model/index.ts";
import type { LoadedCharacterData } from "@/engine/rulesets/dnd3.5/model/loading/DetailedCharacterDataLoader.ts";
import Dnd35View from "@/engine/rulesets/dnd3.5/view/Dnd35View.ts";

/** A character's feats bound to this ruleset's feats view. */
export default class FeatsComponent extends FeatsComponentBase<LoadedCharacterData> {
  protected override allFeats(rulesetData: RulesetData) {
    return Dnd35View.of(rulesetData).feats;
  }
}
