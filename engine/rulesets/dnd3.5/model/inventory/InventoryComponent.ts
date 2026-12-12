import type { InventoryEntry } from "@/engine/core/character/index.ts";
import { InventoryComponentBase } from "@/engine/d20/model/index.ts";
import { ITEM_FIELDS, type ItemFieldValues } from "@/engine/rulesets/dnd3.5/entities/items/fields.ts";
import type { LoadedCharacterData } from "@/engine/rulesets/dnd3.5/model/loading/DetailedCharacterDataLoader.ts";
import InventorySlots from "@/engine/rulesets/dnd3.5/rules/InventorySlots.ts";
import ItemPlacement from "@/engine/rulesets/dnd3.5/rules/ItemPlacement.ts";
import type { Item } from "@/engine/rulesets/dnd3.5/view/rows.ts";
import { ITEM_TYPE } from "@/vocabulary/dnd3.5/fields/index.ts";

/** A character's inventory bound to this ruleset's item fields, slots, and weapon-set rules. */
export default class InventoryComponent extends InventoryComponentBase<LoadedCharacterData, Item, ItemFieldValues> {
  protected override readonly itemTypeField = ITEM_TYPE;

  protected override getSlot(type: string | null, location: string) {
    return InventorySlots.getSlot(type, location);
  }

  protected override heldSets(entry: InventoryEntry<Item>) {
    return ItemPlacement.heldSets(entry);
  }

  protected override readItemFields(item: Item) {
    return ITEM_FIELDS.read(item);
  }
}
