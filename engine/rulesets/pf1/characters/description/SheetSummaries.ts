import type { RulesetSummary } from "@/engine/core/module/index.ts";
import { type SheetClasses, SheetSummariesBase } from "@/engine/d20/characters/index.ts";
import ClassLevels from "@/engine/rulesets/pf1/characters/ClassLevels.ts";
import { LEVEL_WORD } from "@/vocabulary/pf1/classes.ts";

/** Sheet header summary bound to this ruleset's class-level wording and formatting. */
export default class SheetSummaries {
  static describe(classes: SheetClasses): RulesetSummary {
    return SheetSummariesBase.describeWith(classes, {
      formatClassLevel: (name, level) => ClassLevels.format(name, level),
      levelWord: LEVEL_WORD,
      separator: ClassLevels.SEPARATOR,
    });
  }
}
