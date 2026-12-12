/** An item as a ruleset's entity: what the ruleset describes of it, and what its saves store, checked. */

import { z } from "zod";

import { ItemEntityBase, type ItemEntityConfig } from "@/engine/core/entities/index.ts";
import { RULESET_LIMITS } from "@/engine/rulesets/dnd3.5/limits.ts";
import ItemPlacement, { type ItemPlacementDescription } from "@/engine/rulesets/dnd3.5/rules/ItemPlacement.ts";
import Dnd35View from "@/engine/rulesets/dnd3.5/view/Dnd35View.ts";
import type { Dnd35Kinds, Item } from "@/engine/rulesets/dnd3.5/view/rows.ts";
import { ITEM_IS_TEMPLATE, ITEM_SLOT, ITEM_TYPE } from "@/vocabulary/dnd3.5/fields/index.ts";
import { TEMPLATE_ITEM_TYPES } from "@/vocabulary/dnd3.5/itemTemplates.ts";

import { ITEM_FIELDS } from "./fields.ts";

const ITEM_CONFIG: ItemEntityConfig = {
  isTemplateField: ITEM_IS_TEMPLATE,
  maxVariants: RULESET_LIMITS.itemVariants,
  slotField: ITEM_SLOT,
  templateTypes: TEMPLATE_ITEM_TYPES,
  typeField: ITEM_TYPE,
};

/**
 * An item as the ruleset has it: described with its template's fields and requirements, its own over them, and saved
 * by its template rules.
 */
export default class ItemEntity extends ItemEntityBase<
  Dnd35Kinds,
  typeof ITEM_FIELDS.fields,
  ItemPlacementDescription
> {
  /** Its list's filters: templates, or the items that aren't (its template flag). */
  protected static override readonly listFilters = { [ITEM_IS_TEMPLATE]: z.stringbool() };

  protected override readonly fields = ITEM_FIELDS;

  protected override readonly itemConfig = ITEM_CONFIG;

  protected override describePlacement(item: Item): ItemPlacementDescription {
    return ItemPlacement.describe(item);
  }

  protected override findItem(id: string): Item | undefined {
    return Dnd35View.of(this.rulesetData).itemsById.get(id);
  }

  protected override hasItem(id: string): boolean {
    return Dnd35View.of(this.rulesetData).itemsById.has(id);
  }

  protected override slotOfType(type: string | null): string | undefined {
    return ItemPlacement.slotOfType(type);
  }
}
