import type { RulesetData } from "@/engine/core/view/index.ts";
import { LanguagesComponentBase } from "@/engine/d20/model/index.ts";
import type { LoadedCharacterData } from "@/engine/rulesets/pf1/model/loading/DetailedCharacterDataLoader.ts";
import Pf1View from "@/engine/rulesets/pf1/view/Pf1View.ts";
import type { Language } from "@/engine/rulesets/pf1/view/rows.ts";

/** A character's languages bound to this ruleset's languages view. */
export default class LanguagesComponent extends LanguagesComponentBase<LoadedCharacterData, Language> {
  protected override allLanguages(rulesetData: RulesetData) {
    return Pf1View.of(rulesetData).languages;
  }
}
