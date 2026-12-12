import type { RulesetData } from "@/engine/core/view/index.ts";
import { getOperators } from "@/shared/customization/operators.ts";
import {
  deriveNameLabels,
  deriveSegmentLabels,
  isLeafOfKind,
  type OperatorKind,
  type TargetPath,
} from "@/shared/customization/target.ts";
import { stripSeparators } from "@/shared/text.ts";

/** A feat row as `FeatsPathsBase` reads it: its name and whether it is stackable. */
export interface PathFeat {
  name: string;
  stackable: boolean;
}

/**
 * A family's feats' paths, a requirement's only: a modifier grants one feat (`feats.<slug>.possessed`), never a family,
 * whose feats it would mark possessed without giving any (`CategoryPaths.findGrantError`).
 */
const FAMILY_PATHS = [
  { path: "possessed", description: "Whether this feat is possessed", type: "boolean" as const, requirementOnly: true },
  { path: "count", description: "Times this feat was taken", type: "number" as const, requirementOnly: true },
];

const FEAT_PATHS = [
  { path: "possessed", description: "Whether the character has this feat", type: "boolean" as const },
  {
    path: "count",
    description: "Times taken (stackable feats only)",
    type: "number" as const,
    requirementOnly: true,
    stackableOnly: true,
  },
];

/**
 * A family's `count`: how many times the character has its feats, all together. It's read when checked, and isn't
 * enumerable: the family's wildcard (`feats.<family>.*`) reaches its feats only, never their count.
 */
export const FAMILY_COUNT = "count";

/** Shared feats target path category for d20 rulesets: each feat's possession and stackable count, and its families. */
export default abstract class FeatsPathsBase {
  /**
   * Each family's wildcard paths, and its count's, a requirement's only: any feat of the family. A family named like a
   * feat shares the feat's key, where `count` is the feat's (`FeatsComponent.injectGroupings`): the family's count
   * isn't reachable there.
   */
  static generateFamilyPaths(
    featGroupings: string[],
    kind: OperatorKind,
    labels: Record<string, string>,
    featKeys: ReadonlySet<string>,
  ): TargetPath[] {
    const paths: TargetPath[] = [];

    for (const grouping of featGroupings) {
      const displayName = labels[grouping] || grouping;
      for (const subPath of FAMILY_PATHS) {
        if (!isLeafOfKind(subPath, kind)) continue;
        paths.push({
          path: `feats.${grouping}.*.${subPath.path}`,
          category: "feats",
          description: `Any ${displayName} feats — ${subPath.description}`,
          groupDescription: `Any ${displayName} feats`,
          valueType: subPath.type,
          operators: getOperators(subPath.type, kind),
        });
      }
      if (kind === "requirement" && !featKeys.has(grouping)) {
        paths.push({
          path: `feats.${grouping}.${FAMILY_COUNT}`,
          category: "feats",
          description: `${displayName} feats — Times taken, all together`,
          groupDescription: `${displayName} feats`,
          valueType: "number",
          operators: getOperators("number", kind),
        });
      }
    }

    return paths;
  }

  static generateFeatPaths(feats: readonly PathFeat[], kind: OperatorKind): TargetPath[] {
    const paths: TargetPath[] = [];

    for (const feat of feats) {
      const normalizedFeatName = stripSeparators(feat.name);

      for (const subPath of FEAT_PATHS) {
        if (!isLeafOfKind(subPath, kind)) continue;
        if ("stackableOnly" in subPath && subPath.stackableOnly && !feat.stackable) continue;

        paths.push({
          path: `feats.${normalizedFeatName}.${subPath.path}`,
          category: "feats",
          description: subPath.description,
          valueType: subPath.type,
          operators: getOperators(subPath.type, kind),
        });
      }
    }

    return paths;
  }

  /** The feat whose possession a target names (`feats.<slug>.possessed`), or undefined for another target. */
  static parsePossessed(target: string): string | undefined {
    const parts = target.split(".");
    return parts.length === 3 && parts[0] === "feats" && parts[2] === "possessed" ? parts[1] : undefined;
  }

  /** A feat's possession (`feats.<slug>.possessed`): what a modifier sets to grant it, and a requirement checks. */
  static possessed(slug: string): string {
    return `feats.${slug}.possessed`;
  }

  /** The stored field key holding a feat's families. */
  protected abstract readonly familyField: string;

  /** Known feat families in the ruleset's vocabulary, by slug → label. */
  protected abstract readonly knownFamilyLabels: Readonly<Record<string, string>>;

  readonly component = { key: "feats", getter: "getFeats" } as const;

  readonly description = "Feat possession and stackable count";

  /** A modifier setting a feat's possession true grants it (`PossessesVirtually`). */
  readonly grants = { entity: "feat", leaf: "possessed" };

  readonly groupDescriptionTemplates = { feats: "{name} feat possession" };

  readonly label = "Feats";

  readonly name = "feats";

  /** Its paths name a feat by their second segment. */
  readonly names = { entityType: "feats" } as const;

  /** The ruleset's feats with their stackable flag. */
  protected abstract featsOf(rulesetData: RulesetData): readonly PathFeat[];

  /** Every family the rules know or any feat of the ruleset names, by its slug. */
  private familyLabels(rulesetData: RulesetData) {
    const featGroupingLabels: Record<string, string> = { ...this.knownFamilyLabels };
    for (const { field, value } of rulesetData.kindValues("feats"))
      if (field === this.familyField) featGroupingLabels[stripSeparators(value)] = value;
    return featGroupingLabels;
  }

  generate(rulesetData: RulesetData, kind: OperatorKind): TargetPath[] {
    const feats = this.featsOf(rulesetData);
    const familyLabels = this.familyLabels(rulesetData);
    return [
      ...FeatsPathsBase.generateFeatPaths(feats, kind),
      ...FeatsPathsBase.generateFamilyPaths(
        Object.keys(familyLabels),
        kind,
        familyLabels,
        new Set(feats.map((feat) => stripSeparators(feat.name))),
      ),
    ];
  }

  getSegmentLabels(): Record<string, string> {
    return deriveSegmentLabels([...FEAT_PATHS, ...FAMILY_PATHS]);
  }

  /** The ruleset's feats labeled by name, with fallback labels for known families and wildcard groups. */
  labelNames(rulesetData: RulesetData) {
    const fallbacks: Record<string, string> = { ...this.knownFamilyLabels };
    for (const { field, value } of rulesetData.kindValues("feats")) {
      const slug = stripSeparators(value);
      if (!slug) continue;
      fallbacks[slug] ??= value;
      if (field === this.familyField) fallbacks[`${slug}*`] ??= `${value} (Any)`;
    }
    return { fallbacks, names: deriveNameLabels(this.featsOf(rulesetData).map(({ name }) => name)) };
  }
}
