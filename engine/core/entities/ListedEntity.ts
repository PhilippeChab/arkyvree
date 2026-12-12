import type { Fields, NoFields } from "@/engine/core/fields/index.ts";
import type { EntityRecord } from "@/engine/core/module/index.ts";
import RulesError from "@/engine/core/RulesError.ts";
import type { KindRows, ViewLink } from "@/engine/core/view/index.ts";

import CustomizationPageEntity from "./CustomizationPageEntity.ts";
import type { FormBody } from "./RulesetEntity.ts";

/**
 * A kind a ruleset lists (a feat in a pool, a spell on a spell list: their `listedIn` links). A list holds feats or
 * spells, never both, and an entity described carries every link of its own as the ruleset composes them (`links`: its
 * lists, a spell's save), each with its target's name.
 */
export default abstract class ListedEntity<
  V extends KindRows<V>,
  K extends keyof V & string,
  S extends Fields = NoFields,
> extends CustomizationPageEntity<V, K, S> {
  /** Its pools: the aptitudes its `listedIn` links name (a feat's feat pools, a spell's lists), by `?aptitude=`. */
  protected static override readonly pools = { param: "aptitude", role: "listedIn" };

  /** Of a saved entity's own links, those its answer names: all of them, as its page shows them (`describe`). */
  protected override savedLinks(_row: Pick<EntityRecord, "links">, links: readonly ViewLink[]): readonly ViewLink[] {
    return links;
  }

  /** An entity as its page shows it, with all its links (`links`). */
  override describe(id: string) {
    const entity = super.describe(id);
    return { ...entity, links: this.linksIn(entity.id) };
  }

  /**
   * An entity's links as the ruleset composes them (its siblings' merged into the winning copy's, each list the one that
   * stands for it), each with its target's name (`toName`): what its answers carry.
   */
  private linksIn(entityId: string) {
    return this.nameLinks(this.rulesetData.linksOf(entityId));
  }

  /** Records of a page, described: each with all its links (`links`). */
  protected describeListed<T extends Pick<EntityRecord, "fields" | "id" | "links">>(rows: T[]) {
    return this.describeRows(rows).map((row) => ({ ...row, links: this.linksIn(row.id) }));
  }

  /**
   * The lists a form links an entity to (its `listedIn` links: each its list, and its tier on it), none when it leaves
   * them out.
   */
  protected listsOf(body: FormBody): { tier?: number | null; toId: string }[] | undefined {
    return body.lists.find((set) => set.role === "listedIn")?.links;
  }

  /** Refuses linking an entity to a list the other kind uses (`taken`): the ruleset's own and its chain's. */
  protected refuseLists(listIds: string[], taken: Set<string>, message: string) {
    if (listIds.some((id) => taken.has(this.rulesetData.canonicalize(id)))) throw new RulesError("conflict", message);
  }
}
