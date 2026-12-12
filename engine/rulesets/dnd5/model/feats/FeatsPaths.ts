import type { PathCategory } from "@/engine/core/paths/PathCategory.ts";
import type { RulesetData } from "@/engine/core/view/index.ts";
import FeatsPathsBase from "@/engine/d20/paths/FeatsPathsBase.ts";
import type { Dnd5Components } from "@/engine/rulesets/dnd5/model/CharacterComponents.ts";
import Dnd5View from "@/engine/rulesets/dnd5/view/Dnd5View.ts";
import { stripSeparators } from "@/shared/text.ts";
import { FEAT_FAMILIES } from "@/vocabulary/dnd5/feats.ts";
import { FEAT_FAMILY, FEAT_STACKABLE } from "@/vocabulary/dnd5/fields/index.ts";

const KNOWN_FAMILY_LABELS: Record<string, string> = Object.fromEntries(
  FEAT_FAMILIES.map((family) => [stripSeparators(family), family]),
);

/** The feats' target paths: each feat's possession and count, and its family's. */
export default class FeatsPaths extends FeatsPathsBase implements PathCategory<Dnd5Components> {
  protected override readonly familyField = FEAT_FAMILY;

  protected override readonly knownFamilyLabels = KNOWN_FAMILY_LABELS;

  protected override featsOf(rulesetData: RulesetData) {
    return Dnd5View.of(rulesetData).feats.map((feat) => ({
      name: feat.name,
      stackable: Boolean(feat.fields[FEAT_STACKABLE]),
    }));
  }
}
