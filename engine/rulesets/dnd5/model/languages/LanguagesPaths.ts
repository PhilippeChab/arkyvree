import type { PathCategory } from "@/engine/core/paths/PathCategory.ts";
import type { RulesetData } from "@/engine/core/view/index.ts";
import LanguagesPathsBase, { type LanguagePathDescriptions } from "@/engine/d20/paths/LanguagesPathsBase.ts";
import type { Dnd5Components } from "@/engine/rulesets/dnd5/model/CharacterComponents.ts";
import Dnd5View from "@/engine/rulesets/dnd5/view/Dnd5View.ts";

const DESCRIPTIONS: LanguagePathDescriptions = {
  extraPicks: "Extra languages to pick",
  known: "Whether the character speaks this language",
};

/** The languages' target paths: whether the character speaks each of the ruleset's, and its extra picks. */
export default class LanguagesPaths extends LanguagesPathsBase implements PathCategory<Dnd5Components> {
  protected override readonly descriptions = DESCRIPTIONS;

  protected override languagesOf(rulesetData: RulesetData) {
    return Dnd5View.of(rulesetData).languages;
  }
}
