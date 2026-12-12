import { CharacterComponent } from "@/engine/core/character/index.ts";
import type { RulesetData, RulesetView } from "@/engine/core/view/index.ts";
import { FAMILY_COUNT } from "@/engine/d20/paths/FeatsPathsBase.ts";
import { stripSeparators } from "@/shared/text.ts";

import type { FeatEntry } from "./FeatsComponentBase.ts";

/** What `FeatGroupingsComponentBase` reads and fills on the character's `FeatsComponent`. */
interface FeatsTarget {
  getFeat(featName: string): FeatEntry | undefined;
  injectGroupings(groupings: Record<string, Record<string, FeatEntry>>): void;
}

type FeatGroup = Record<string, FeatEntry>;
type FeatGroupingsData = Record<string, FeatGroup>;

function familyGroup(): FeatGroup {
  const group: FeatGroup = {};
  Object.defineProperty(group, FAMILY_COUNT, {
    get: () => Object.values(group).reduce((total, feat) => total + feat.count, 0),
  });
  return group;
}

/** Shared feat-family groupings component base for d20 rulesets. */
export default abstract class FeatGroupingsComponentBase<D> extends CharacterComponent<D> {
  constructor(private readonly feats: FeatsTarget) {
    super();
  }

  private readonly featGroupings: FeatGroupingsData = {};

  /** The stored field key holding a feat's families. */
  protected abstract readonly familyField: string;

  /** Known feat families in the ruleset's vocabulary (seeded as empty groups when no feat belongs to them). */
  protected abstract readonly knownFamilies: readonly string[];

  /** All feats visible in the ruleset view. */
  protected abstract allFeats(rulesetData: RulesetData): readonly { id: string; name: string }[];

  /** The variant suffix of a feat within its family (e.g. "Longsword" for "Weapon Focus: Longsword"), if any. */
  protected abstract variantOf(featName: string, familyName: string): string | undefined;

  /** Registers every family of the ruleset's feats, seeds known empty families, and injects them into `FeatsComponent`. */
  override initialize(_data: D, { rulesetData }: RulesetView) {
    const rulesetFeatsById = new Map(this.allFeats(rulesetData).map((feat) => [feat.id, feat]));
    for (const { entityIds, field, value } of rulesetData.kindValues("feats")) {
      if (field !== this.familyField) continue;
      for (const featId of entityIds) {
        const feat = rulesetFeatsById.get(featId);
        if (feat) this.registerFeat(feat, [value]);
      }
    }
    this.seedEmptyFamilies(this.knownFamilies);
    this.feats.injectGroupings(this.featGroupings);
  }

  /** Seeds an empty group for each known family that no feat of the ruleset currently belongs to. */
  private seedEmptyFamilies(families: readonly string[]): void {
    for (const family of families) {
      const key = stripSeparators(family);
      if (key && !this.featGroupings[key]) this.featGroupings[key] = familyGroup();
    }
  }

  getFeatGroupings(): FeatGroupingsData {
    return this.featGroupings;
  }

  /** Registers `feat` in each of its `families`. */
  registerFeat(feat: { name: string }, families: readonly string[]): void {
    for (const familyName of families) {
      const normalizedFamily = stripSeparators(familyName);

      const variant = stripSeparators(this.variantOf(feat.name, familyName) ?? feat.name);
      if (variant === FAMILY_COUNT) continue;

      const featState = this.feats.getFeat(feat.name);
      if (!featState) continue;

      if (!this.featGroupings[normalizedFamily]) this.featGroupings[normalizedFamily] = familyGroup();

      this.featGroupings[normalizedFamily][variant] = featState;
    }
  }
}
