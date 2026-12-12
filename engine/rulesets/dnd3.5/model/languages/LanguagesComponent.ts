import type { RulesetData } from "@/engine/core/view/index.ts";
import { LanguagesComponentBase } from "@/engine/d20/model/index.ts";
import type { LoadedCharacterData } from "@/engine/rulesets/dnd3.5/model/loading/DetailedCharacterDataLoader.ts";
import Dnd35View from "@/engine/rulesets/dnd3.5/view/Dnd35View.ts";
import type { Language } from "@/engine/rulesets/dnd3.5/view/rows.ts";

/** A character's languages bound to this ruleset's languages view. */
export default class LanguagesComponent extends LanguagesComponentBase<LoadedCharacterData, Language> {
  protected override allLanguages(rulesetData: RulesetData) {
    return Dnd35View.of(rulesetData).languages;
  }
}
