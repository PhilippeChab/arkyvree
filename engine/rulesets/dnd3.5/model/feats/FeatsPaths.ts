import type { PathCategory } from "@/engine/core/paths/PathCategory.ts";
import type { RulesetData } from "@/engine/core/view/index.ts";
import FeatsPathsBase from "@/engine/d20/paths/FeatsPathsBase.ts";
import type { Dnd35Components } from "@/engine/rulesets/dnd3.5/model/CharacterComponents.ts";
import Dnd35View from "@/engine/rulesets/dnd3.5/view/Dnd35View.ts";
import { stripSeparators } from "@/shared/text.ts";
import { FEAT_FAMILIES } from "@/vocabulary/dnd3.5/feats.ts";
import { FEAT_FAMILY, FEAT_STACKABLE } from "@/vocabulary/dnd3.5/fields/index.ts";

const KNOWN_FAMILY_LABELS: Record<string, string> = Object.fromEntries(
  FEAT_FAMILIES.map((family) => [stripSeparators(family), family]),
);

/** The feats' target paths: each feat's possession and count, and its family's. */
export default class FeatsPaths extends FeatsPathsBase implements PathCategory<Dnd35Components> {
  protected override readonly familyField = FEAT_FAMILY;

  protected override readonly knownFamilyLabels = KNOWN_FAMILY_LABELS;

  protected override featsOf(rulesetData: RulesetData) {
    return Dnd35View.of(rulesetData).feats.map((feat) => ({
      name: feat.name,
      stackable: Boolean(feat.fields[FEAT_STACKABLE]),
    }));
  }
}
