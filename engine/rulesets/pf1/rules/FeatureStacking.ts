/** Whether a class's levels would grant a feat that doesn't stack at more than one of them. */

import { FeatureStackingBase } from "@/engine/core/entities/index.ts";
import Pf1View from "@/engine/rulesets/pf1/view/Pf1View.ts";

import FeatRules from "./FeatRules.ts";

/** Non-stackable feat grant checks and card notes for this ruleset's class levels. */
export default class FeatureStacking extends FeatureStackingBase {
  protected override findFeat(featId: string) {
    return Pf1View.of(this.view.rulesetData).featsById.get(featId);
  }

  protected override grantedFeatIdsOf(levelId: string) {
    return Pf1View.of(this.view.rulesetData)
      .grantedFeatsOf(levelId)
      .map(({ toId }) => toId);
  }

  protected override isStackable(featId: string) {
    return FeatRules.of(this.view.rulesetData).isStackable(featId);
  }

  protected override ownerLevels() {
    return Pf1View.of(this.view.rulesetData).classLevelsByClass.get(this.owner.id) ?? [];
  }
}
