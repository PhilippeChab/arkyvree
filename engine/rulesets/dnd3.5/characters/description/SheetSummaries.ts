import type { RulesetSummary } from "@/engine/core/module/index.ts";
import { type SheetClasses, SheetSummariesBase } from "@/engine/d20/characters/index.ts";
import ClassLevels from "@/engine/rulesets/dnd3.5/characters/ClassLevels.ts";
import { LEVEL_WORD } from "@/vocabulary/dnd3.5/classes.ts";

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
