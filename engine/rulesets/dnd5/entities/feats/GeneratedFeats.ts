import { type GeneratedFeat, GeneratedFeatsBase } from "@/engine/core/entities/index.ts";
import type { BroughtEntity } from "@/engine/core/module/index.ts";
import Dnd5View from "@/engine/rulesets/dnd5/view/Dnd5View.ts";
import { FEAT_GENERATED } from "@/vocabulary/dnd5/fields/index.ts";

/** A set of feats an entity brings, bound to this ruleset's feats view and generated flag. */
export default abstract class GeneratedFeats extends GeneratedFeatsBase {
  /** A generated feat as the seeders write it (`BroughtEntity`), in its pool (`pool`, by name), generated. */
  static override toBrought(feat: GeneratedFeat, pool: string): BroughtEntity {
    return GeneratedFeatsBase.toBrought(feat, pool, FEAT_GENERATED);
  }

  protected override readonly generatedField = FEAT_GENERATED;

  protected override allFeats() {
    return Dnd5View.of(this.view.rulesetData).feats;
  }

  protected override generatedFeats() {
    return Dnd5View.of(this.view.rulesetData).feats.filter((feat) => feat.fields[FEAT_GENERATED] === true);
  }
}
