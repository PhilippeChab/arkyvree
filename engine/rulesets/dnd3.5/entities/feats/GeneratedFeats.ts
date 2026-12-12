import { GeneratedFeatsBase } from "@/engine/core/entities/index.ts";
import Dnd35View from "@/engine/rulesets/dnd3.5/view/Dnd35View.ts";
import { FEAT_GENERATED } from "@/vocabulary/dnd3.5/fields/index.ts";

/** A set of feats an entity brings, bound to this ruleset's feats view and generated flag. */
export default abstract class GeneratedFeats extends GeneratedFeatsBase {
  protected override readonly generatedField = FEAT_GENERATED;

  protected override allFeats() {
    return Dnd35View.of(this.view.rulesetData).feats;
  }

  protected override generatedFeats() {
    return Dnd35View.of(this.view.rulesetData).feats.filter((feat) => feat.fields[FEAT_GENERATED] === true);
  }
}
