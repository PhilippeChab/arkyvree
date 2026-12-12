import { GeneratedFeatsBase } from "@/engine/core/entities/index.ts";
import Pf1View from "@/engine/rulesets/pf1/view/Pf1View.ts";
import { FEAT_GENERATED } from "@/vocabulary/pf1/fields/index.ts";

/** A set of feats an entity brings, bound to this ruleset's feats view and generated flag. */
export default abstract class GeneratedFeats extends GeneratedFeatsBase {
  protected override readonly generatedField = FEAT_GENERATED;

  protected override allFeats() {
    return Pf1View.of(this.view.rulesetData).feats;
  }

  protected override generatedFeats() {
    return Pf1View.of(this.view.rulesetData).feats.filter((feat) => feat.fields[FEAT_GENERATED] === true);
  }
}
