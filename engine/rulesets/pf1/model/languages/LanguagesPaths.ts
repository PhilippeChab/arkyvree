import type { PathCategory } from "@/engine/core/paths/PathCategory.ts";
import type { RulesetData } from "@/engine/core/view/index.ts";
import LanguagesPathsBase, { type LanguagePathDescriptions } from "@/engine/d20/paths/LanguagesPathsBase.ts";
import type { Pf1Components } from "@/engine/rulesets/pf1/model/CharacterComponents.ts";
import Pf1View from "@/engine/rulesets/pf1/view/Pf1View.ts";

const DESCRIPTIONS: LanguagePathDescriptions = {
  extraPicks: "Languages to pick past Intelligence and Linguistics ranks (a loremaster's 4th level)",
  known: "Whether the character speaks this language, picked or granted: a modifier setting it true grants it",
};

/** The languages' target paths: whether the character speaks each of the ruleset's, and its extra picks. */
export default class LanguagesPaths extends LanguagesPathsBase implements PathCategory<Pf1Components> {
  protected override readonly descriptions = DESCRIPTIONS;

  protected override languagesOf(rulesetData: RulesetData) {
    return Pf1View.of(rulesetData).languages;
  }
}
