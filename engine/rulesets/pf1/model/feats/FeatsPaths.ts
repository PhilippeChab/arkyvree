import type { PathCategory } from "@/engine/core/paths/PathCategory.ts";
import type { RulesetData } from "@/engine/core/view/index.ts";
import FeatsPathsBase from "@/engine/d20/paths/FeatsPathsBase.ts";
import type { Pf1Components } from "@/engine/rulesets/pf1/model/CharacterComponents.ts";
import Pf1View from "@/engine/rulesets/pf1/view/Pf1View.ts";
import { stripSeparators } from "@/shared/text.ts";
import { FEAT_FAMILIES } from "@/vocabulary/pf1/feats.ts";
import { FEAT_FAMILY, FEAT_STACKABLE } from "@/vocabulary/pf1/fields/index.ts";

const KNOWN_FAMILY_LABELS: Record<string, string> = Object.fromEntries(
  FEAT_FAMILIES.map((family) => [stripSeparators(family), family]),
);

/** The feats' target paths: each feat's possession and count, and its family's. */
export default class FeatsPaths extends FeatsPathsBase implements PathCategory<Pf1Components> {
  protected override readonly familyField = FEAT_FAMILY;

  protected override readonly knownFamilyLabels = KNOWN_FAMILY_LABELS;

  protected override featsOf(rulesetData: RulesetData) {
    return Pf1View.of(rulesetData).feats.map((feat) => ({
      name: feat.name,
      stackable: Boolean(feat.fields[FEAT_STACKABLE]),
    }));
  }
}
