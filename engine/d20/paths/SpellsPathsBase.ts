import CategoryPaths from "@/engine/core/paths/CategoryPaths.ts";
import type { NamedSegment } from "@/engine/core/paths/PathCategory.ts";
import type { RulesetData, ViewLink } from "@/engine/core/view/index.ts";
import { formatFieldName } from "@/shared/customization/fields.ts";
import { getOperators } from "@/shared/customization/operators.ts";
import {
  deriveNameLabels,
  deriveSegmentLabels,
  isLeafOfKind,
  type OperatorKind,
  type TargetPath,
} from "@/shared/customization/target.ts";
import { capitalize, stripSeparators } from "@/shared/text.ts";

/** A spell as `SpellsPathsBase` reads it: its name, listed fields, and `listedIn` links. */
export interface PathSpell {
  listedFields: string[];
  lists: readonly Pick<ViewLink, "tier" | "toId">[];
  name: string;
}

/** A spell grouping field (e.g. school, descriptor) surfaced under `spells.groups.<slug>.*.dc.*`. */
export interface SpellGroupingField {
  field: string;
  label: string;
}

/** What `SpellsPathsBase` reads of the ruleset's spell lists. */
export interface SpellListInfo {
  featListIds: Set<string>;
  spellSlugByAptitudeId: Map<string, string>;
}

const NAVIGATABLE_SPELL_DC_PATHS = [
  { path: "dc.misc", description: "Other bonuses to spell DC", type: "number" as const },
  { path: "dc.total", description: "Final DC for this spell", type: "number" as const, requirementOnly: true },
];

/** Shared spells target path category for d20 rulesets: spell DC, possession, groupings, and fields. */
export default abstract class SpellsPathsBase {
  /**
   * The DC paths of these groupings (`spells.groups.<grouping>.*.dc.misc`) or of these spells (`wildcard` false:
   * `spells.<spell>.dc.*.misc`).
   */
  static generateGroupingPaths(
    spellGroupings: string[],
    kind: OperatorKind,
    wildcard = true,
    groupLabel?: string,
  ): TargetPath[] {
    const paths: TargetPath[] = [];

    for (const grouping of spellGroupings) {
      for (const subPath of NAVIGATABLE_SPELL_DC_PATHS) {
        if (!isLeafOfKind(subPath, kind)) continue;
        const prefix = groupLabel ? `${capitalize(grouping)} ${groupLabel}` : capitalize(grouping);
        const leaf = subPath.path.slice("dc.".length);
        paths.push({
          path: wildcard ? `spells.groups.${grouping}.*.dc.${leaf}` : `spells.${grouping}.dc.*.${leaf}`,
          category: "spells",
          description: `${kind === "requirement" ? "Any" : "All"} ${prefix} — ${subPath.description}`,
          ...(groupLabel && { groupDescription: `${capitalize(grouping)} ${groupLabel} spells` }),
          valueType: subPath.type,
          operators: getOperators(subPath.type, kind),
        });
      }
    }

    return paths;
  }

  /** Each spell's field paths and `known` paths on each spell list (excluding feat-brought lists). */
  static generateSpellPaths(
    spells: readonly PathSpell[],
    spellSlugByAptitudeId: Map<string, string>,
    featListIds: Set<string>,
    kind: OperatorKind,
  ): TargetPath[] {
    const paths: TargetPath[] = [];

    for (const spell of spells) {
      const normalizedSpellName = stripSeparators(spell.name);

      for (const field of spell.listedFields) {
        paths.push({
          path: `spells.${normalizedSpellName}.fields.${field}`,
          category: "spells",
          description: `${spell.name} ${formatFieldName(field)} field`,
          valueType: "string",
          operators: kind === "modifier" ? ["add", "subtract"] : ["contains", "not_contains"],
          readsMany: true,
        });
      }
    }

    const aptitudeIdToSlug = new Map([...spellSlugByAptitudeId].filter(([aptitudeId]) => !featListIds.has(aptitudeId)));

    const seen = new Set<string>();
    for (const spell of spells) {
      const spellSlug = stripSeparators(spell.name);
      for (const link of spell.lists) {
        if (link.tier == null) continue;
        const aptSlug = aptitudeIdToSlug.get(link.toId);
        if (!aptSlug) continue;

        const path = `spells.${spellSlug}.${aptSlug}.known`;
        if (seen.has(path)) continue;
        seen.add(path);

        paths.push({
          path,
          category: "spells",
          description: `Whether ${spell.name} is known`,
          valueType: "boolean",
          operators: getOperators("boolean", kind),
        });
      }
    }

    return paths;
  }

  /** A grouping's spells' DC bonus (`spells.groups.<slug>.*.dc.misc`), by the grouping's name. */
  static groupDcMisc(groupingName: string): string {
    return `spells.groups.${stripSeparators(groupingName)}.*.dc.misc`;
  }

  /** Whether a target is a spell's (`spells.…`): a spell's modifiers apply after the others. */
  static isSpellTarget(target: string): boolean {
    return target.startsWith("spells.");
  }

  /** The spell and list a target makes known (`spells.<spell>.<list>.known`), or undefined for another target. */
  static parseKnown(target: string): { list: string; spell: string } | undefined {
    const parts = target.split(".");
    return parts.length === 4 && parts[0] === "spells" && parts[3] === "known"
      ? { spell: parts[1], list: parts[2] }
      : undefined;
  }

  /** Spell grouping fields (e.g. school, and descriptor in 3.5/PF1). */
  protected abstract readonly groupingFields: readonly SpellGroupingField[];

  readonly component = { key: "spells", getter: "getSpells" } as const;

  readonly description = "Spell DC, possession, and fields";

  /** A modifier setting a spell known on a list true grants it there (`PossessesVirtually`). */
  readonly grants = { entity: "spell", leaf: "known" };

  readonly groupDescriptionTemplates = { spells: "{name} spell DC and fields" };

  readonly label = "Spells";

  readonly name = "spells";

  /** Its paths name a spell, and the list it's known on (`nameSegments`). */
  readonly segmentKinds = ["spells", "aptitudes"] as const;

  /** The ruleset's aptitudes as the view holds them. */
  protected abstract aptitudesOf(rulesetData: RulesetData): readonly { name: string }[];

  /** The ruleset's spell lists metadata (`SpellLists.of`). */
  protected abstract spellListsOf(rulesetData: RulesetData): SpellListInfo;

  /** The ruleset's spells with their listed fields and `listedIn` links. */
  protected abstract spellsOf(rulesetData: RulesetData): readonly PathSpell[];

  /** Converts a spell list aptitude name to its short spell-possession slug. */
  protected abstract toPossessionSlug(name: string, keyOf?: (text: string) => string): string;

  /** Each spell a list has at a level, by its slug: its own DC paths. */
  private leveledSpellNames(spells: readonly PathSpell[]) {
    return [
      ...new Set(
        spells
          .filter((spell) => spell.lists.some((link) => link.tier != null))
          .map((spell) => stripSeparators(spell.name)),
      ),
    ];
  }

  generate(rulesetData: RulesetData, kind: OperatorKind): TargetPath[] {
    const spells = this.spellsOf(rulesetData);
    const spellLists = this.spellListsOf(rulesetData);
    const spellValues = rulesetData.kindValues("spells");
    return [
      ...SpellsPathsBase.generateSpellPaths(spells, spellLists.spellSlugByAptitudeId, spellLists.featListIds, kind),
      ...this.groupingFields.flatMap(({ field, label }) =>
        SpellsPathsBase.generateGroupingPaths(CategoryPaths.collectValueSlugs(spellValues, field), kind, true, label),
      ),
      ...SpellsPathsBase.generateGroupingPaths(this.leveledSpellNames(spells), kind, false),
    ];
  }

  getSegmentLabels(): Record<string, string> {
    return {
      fields: "Fields",
      known: "Known",
      ...deriveSegmentLabels(NAVIGATABLE_SPELL_DC_PATHS, { dc: "DC", groups: "Schools" }),
    };
  }

  /** Labels the ruleset's spells by name, with fallbacks for list slugs, listed fields, and values. */
  labelNames(rulesetData: RulesetData) {
    const fallbacks: Record<string, string> = {};
    for (const { name } of this.aptitudesOf(rulesetData))
      fallbacks[this.toPossessionSlug(name)] ??= name.replace(/ Spells$/, "");
    for (const { field, value } of rulesetData.kindValues("spells")) {
      fallbacks[field] ??= formatFieldName(field);
      const slug = stripSeparators(value);
      if (/\p{L}/u.test(slug)) fallbacks[slug] ??= value;
    }
    return { fallbacks, names: deriveNameLabels(this.spellsOf(rulesetData).map(({ name }) => name)) };
  }

  /** Names the spell and list segments of a spell target path. */
  nameSegments(segments: readonly string[]): NamedSegment[] {
    if (segments[1] === "groups") return [];
    const spell = { entityType: "spells", segment: 1 };
    if (segments[2] === "fields") return [spell];
    const list = {
      entityType: "aptitudes",
      slugOf: (name: string, keyOf?: (text: string) => string) => this.toPossessionSlug(name, keyOf),
    };
    return [spell, { ...list, segment: segments[2] === "dc" ? 3 : 2 }];
  }
}
