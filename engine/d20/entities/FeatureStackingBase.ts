import RulesError from "@/engine/core/RulesError.ts";
import type { RulesetView } from "@/engine/core/view/index.ts";

/** A level's feats it grants, before a save and once written, by the ids the view knows them by, and its number. */
interface LevelGrants {
  after: readonly string[];
  before: readonly string[];
  position: number;
}

/** A class level as feature-stacking checks read it. */
export interface FeatureLevel {
  id: string;
  position: number;
}

/**
 * The notes on a feat that isn't Stackable, which the class's card shows, in its rules' words: the levels that grant it
 * (`from`), which a click on another moves it from (`moveText`), and those past its first, which give nothing there
 * (`idle`, `idleText`), the feat as its first level names it (`toId`).
 */
export interface FeatureNote {
  from: string[];
  idle: string[];
  idleText: string;
  moveText: string;
  toId: string;
}

/**
 * Shared feature-stacking checks and card notes for a class's granted feats across rulesets: refuses granting a
 * non-stackable feat at a new level when the class already grants it at another level.
 */
export default abstract class FeatureStackingBase {
  constructor(
    protected readonly view: RulesetView,
    protected readonly owner: { id: string; name: string },
  ) {}

  /** Levels' numbers as a sentence names them: "level 5", "levels 1 and 5", "levels 1, 5 and 9". */
  static formatLevels(positions: readonly number[]) {
    if (positions.length === 1) return `level ${positions[0]}`;
    return `levels ${positions.slice(0, -1).join(", ")} and ${positions.at(-1)}`;
  }

  /** Looks up a feat by canonical id in the ruleset's view. */
  protected abstract findFeat(featId: string): { id: string; name: string } | undefined;

  /** The feat ids currently granted by a class level in the view. */
  protected abstract grantedFeatIdsOf(levelId: string): readonly string[];

  /** Whether a feat may be granted more than once. */
  protected abstract isStackable(featId: string): boolean;

  /** All levels belonging to `owner` in the view. */
  protected abstract ownerLevels(): readonly FeatureLevel[];

  /** Feats' ids as the view knows them (`canonicalize`). */
  private canonical(featIds: readonly string[]) {
    return featIds.map((id) => this.view.rulesetData.canonicalize(id));
  }

  /** The class's levels' feats, as the view has them and once written (`changed`, by level id: the others kept). */
  private levelsOf(changed: ReadonlyMap<string, readonly string[]>): LevelGrants[] {
    return this.ownerLevels().map((level) => {
      const before = this.canonical(this.grantedFeatIdsOf(level.id));
      const after = changed.get(level.id);
      return { after: after ? this.canonical(after) : before, before, position: level.position };
    });
  }

  /**
   * Refuses levels' grants once written that grant a non-stackable feat at a level past another the class already
   * grants it at. Existing repeats stand while no new level adds the feat.
   */
  check(
    changed: ReadonlyMap<string, readonly string[]>,
    added: readonly { feats: readonly string[]; position: number }[] = [],
  ) {
    const levels = [
      ...this.levelsOf(changed),
      ...added.map(({ feats, position }) => ({ after: this.canonical(feats), before: [], position })),
    ];
    for (const featId of new Set(levels.flatMap(({ after }) => after))) {
      const feat = this.findFeat(featId);
      if (!feat || this.isStackable(featId)) continue;
      const at = levels.filter(({ after }) => after.includes(featId));
      if (at.length < 2 || at.every(({ before }) => before.includes(featId))) continue;
      const where = FeatureStackingBase.formatLevels(at.map(({ position }) => position).toSorted((a, b) => a - b));
      const message = `${feat.name} isn't Stackable: ${this.owner.name} can grant it at one level, not at ${where}`;
      throw new RulesError("conflict", message);
    }
  }

  /**
   * The notes on what the class's levels grant once written, one per non-stackable feat granted by the class.
   */
  describeNotes(changed: ReadonlyMap<string, readonly string[]>, words: { repeat: string; single: string }) {
    const levels = this.ownerLevels().toSorted((a, b) => a.position - b.position);
    const feats = new Map<string, { at: FeatureLevel[]; name: string; toId: string }>();
    for (const level of levels) {
      for (const toId of changed.get(level.id) ?? this.grantedFeatIdsOf(level.id)) {
        const featId = this.view.rulesetData.canonicalize(toId);
        const feat = this.findFeat(featId);
        if (!feat || this.isStackable(featId)) continue;
        const held = feats.get(featId) ?? { at: [], name: feat.name, toId };
        if (!held.at.includes(level)) held.at.push(level);
        feats.set(featId, held);
      }
    }
    return [...feats.values()].map(({ at, name, toId }): FeatureNote => {
      const fill = (template: string, position: string) =>
        template.replace("{name}", () => name).replace("{position}", () => position);
      return {
        from: at.map((level) => level.id),
        idle: at.slice(1).map((level) => level.id),
        idleText: fill(words.repeat, `level ${at[0].position}`),
        moveText: fill(words.single, FeatureStackingBase.formatLevels(at.map((level) => level.position))),
        toId,
      };
    });
  }
}
