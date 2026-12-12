import type { RulesetData } from "@/engine/core/view/index.ts";
import { getOperators } from "@/shared/customization/operators.ts";
import {
  deriveNameLabels,
  deriveSegmentLabels,
  type OperatorKind,
  type TargetPath,
} from "@/shared/customization/target.ts";
import { stripSeparators } from "@/shared/text.ts";

/** Ruleset-specific path descriptions for `languages.<slug>.known` and `languages.extrapicks`. */
export interface LanguagePathDescriptions {
  extraPicks: string;
  known: string;
}

const DEFAULT_DESCRIPTIONS: LanguagePathDescriptions = {
  extraPicks: "Extra languages to pick",
  known: "Whether the character speaks this language",
};

/** Shared languages target path category for d20 rulesets: spoken languages and extra language picks. */
export default abstract class LanguagesPathsBase {
  /** Each language's paths (`languages.<slug>.known`), and the extra picks' (`languages.extrapicks`). */
  static generateLanguagePaths(
    languages: readonly { name: string }[],
    kind: OperatorKind,
    descriptions: LanguagePathDescriptions = DEFAULT_DESCRIPTIONS,
  ): TargetPath[] {
    const entries = [
      ...languages.map(({ name }) => ({
        description: descriptions.known,
        path: `languages.${stripSeparators(name)}.known`,
        type: "boolean" as const,
      })),
      {
        description: descriptions.extraPicks,
        path: "languages.extrapicks",
        type: "number" as const,
      },
    ];
    return entries.map(({ path, description, type }) => ({
      path,
      category: "languages",
      description,
      valueType: type,
      operators: getOperators(type, kind),
    }));
  }

  /** The language whose knowledge a target names (`languages.<slug>.known`), or undefined for another target. */
  static parseKnown(target: string): string | undefined {
    const parts = target.split(".");
    return parts.length === 3 && parts[0] === "languages" && parts[2] === "known" ? parts[1] : undefined;
  }

  /** Ruleset-specific descriptions for `known` and `extrapicks` paths. */
  protected abstract readonly descriptions: LanguagePathDescriptions;

  readonly component = { key: "languages", getter: "getLanguages" } as const;

  readonly description = "Languages spoken, and the extra ones to pick";

  /** A modifier setting a language known true grants it (`PossessesVirtually`). */
  readonly grants = { entity: "language", leaf: "known" };

  readonly groupDescriptionTemplates = { languages: "{name} language" };

  readonly label = "Languages";

  readonly name = "languages";

  /** Its paths name a language by their second segment. */
  readonly names = { entityType: "languages", fixed: ["extrapicks"] } as const;

  /** The ruleset's languages as the view holds them. */
  protected abstract languagesOf(rulesetData: RulesetData): readonly { name: string }[];

  generate(rulesetData: RulesetData, kind: OperatorKind): TargetPath[] {
    return LanguagesPathsBase.generateLanguagePaths(this.languagesOf(rulesetData), kind, this.descriptions);
  }

  getSegmentLabels(): Record<string, string> {
    return deriveSegmentLabels([{ path: "known" }, { path: "extrapicks" }], { extrapicks: "Extra Picks" });
  }

  /** The ruleset's languages, labeled by their names. */
  labelNames(rulesetData: RulesetData) {
    return { names: deriveNameLabels(this.languagesOf(rulesetData).map(({ name }) => name)) };
  }
}
