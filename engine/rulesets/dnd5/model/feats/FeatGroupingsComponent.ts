import type { RulesetData } from "@/engine/core/view/index.ts";
import { FeatGroupingsComponentBase } from "@/engine/d20/model/index.ts";
import type { LoadedCharacterData } from "@/engine/rulesets/dnd5/model/loading/DetailedCharacterDataLoader.ts";
import FeatRules from "@/engine/rulesets/dnd5/rules/FeatRules.ts";
import Dnd5View from "@/engine/rulesets/dnd5/view/Dnd5View.ts";
import { FEAT_FAMILIES } from "@/vocabulary/dnd5/feats.ts";
import { FEAT_FAMILY } from "@/vocabulary/dnd5/fields/index.ts";

/** A character's feat families bound to this ruleset's feat families and rules. */
export default class FeatGroupingsComponent extends FeatGroupingsComponentBase<LoadedCharacterData> {
  protected override readonly familyField = FEAT_FAMILY;

  protected override readonly knownFamilies = FEAT_FAMILIES;

  protected override allFeats(rulesetData: RulesetData) {
    return Dnd5View.of(rulesetData).feats;
  }

  protected override variantOf(featName: string, familyName: string) {
    return FeatRules.variantOf(featName, familyName);
  }
}
