import { CharacterComponent } from "@/engine/core/character/index.ts";
import type { RulesetData, RulesetView } from "@/engine/core/view/index.ts";
import { stripSeparators } from "@/shared/text.ts";

interface FeatsData {
  [key: string]: FeatEntry | FeatGroupEntry;
}

type FeatGroupEntry = Record<string, FeatEntry>;

export interface FeatEntry {
  count: number;
  name: string;
  possessed: boolean;
}

/** A feat's entry, not a family's group: a group's values are its feats. */
function isFeatEntry(entry: FeatEntry | FeatGroupEntry | undefined): entry is FeatEntry {
  return typeof entry?.possessed === "boolean";
}

/**
 * Shared feats component base for d20 rulesets: tracks possession and count for every feat in the ruleset and merges
 * feat family groupings under their names.
 */
export default abstract class FeatsComponentBase<
  D extends { feats: readonly { entity: { name: string } }[] },
> extends CharacterComponent<D> {
  /** A feat the character has without a pick (`given` when a modifier grants it). */
  static toVirtualFeat<F extends { id: string }>(feat: F, given: boolean, rulesetData: RulesetData) {
    return {
      entity: feat,
      given,
      modifiers: rulesetData.modifiersBySource.get(feat.id) ?? [],
      requirements: rulesetData.requirementsByEntity.get(feat.id) ?? [],
      step: "feats" as const,
      virtual: true as const,
    };
  }

  private readonly feats: FeatsData = {};

  /** All feats visible in the ruleset view. */
  protected abstract allFeats(rulesetData: RulesetData): readonly { name: string }[];

  /** An entry for each of the ruleset's feats: possessed, and counted, as many times as the character has it. */
  override initialize({ feats }: Pick<D, "feats">, { rulesetData }: RulesetView) {
    const possessedCounts = new Map<string, number>();
    for (const { entity } of feats) {
      const name = stripSeparators(entity.name);
      possessedCounts.set(name, (possessedCounts.get(name) ?? 0) + 1);
    }

    for (const feat of this.allFeats(rulesetData)) {
      const normalizedName = stripSeparators(feat.name);
      const count = possessedCounts.get(normalizedName) ?? 0;

      this.feats[normalizedName] = {
        name: feat.name,
        possessed: count > 0,
        count,
      };
    }
  }

  /** The feat of that name: none for a family's name, whose group no feat shares. */
  getFeat(featName: string): FeatEntry | undefined {
    const entry = this.feats[stripSeparators(featName)];
    return isFeatEntry(entry) ? entry : undefined;
  }

  getFeats(): FeatsData {
    return this.feats;
  }

  /** Grants the feat of that name (or slug) to a character: possessed, and counted once. */
  grant(featName: string): void {
    const feat = this.getFeat(featName);
    if (!feat) return;
    feat.possessed = true;
    feat.count += 1;
  }

  /** Merges each family's feats under its name so `feats.<family>.*` reaches them. */
  injectGroupings(groupings: Record<string, Record<string, FeatEntry>>) {
    for (const [key, group] of Object.entries(groupings)) {
      const feat = this.feats[key];
      if (!feat) {
        this.feats[key] = group;
        continue;
      }
      for (const [variant, member] of Object.entries(group))
        if (member !== feat && !(variant in feat)) (feat as FeatGroupEntry)[variant] = member;
    }
  }
}
