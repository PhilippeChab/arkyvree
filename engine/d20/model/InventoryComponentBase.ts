import { CharacterComponent, type InventoryEntry } from "@/engine/core/character/index.ts";
import { OwnerValues } from "@/engine/core/fields/index.ts";
import type { ViewEntity } from "@/engine/core/view/index.ts";

type InventoryData = Record<string, InventorySlotData> & {
  weaponsets: WeaponSetInventory;
};

type InventorySlotData = {
  fields: Record<string, string>;
} | null;

type WeaponSetInventory = Record<
  string,
  {
    mainhand: InventorySlotData;
    offhand: InventorySlotData;
    twohanded: InventorySlotData;
  }
>;

/** An item the character has equipped in a slot, with its parsed fields. */
export interface EquippedEntry<I extends ViewEntity, F> {
  entry: InventoryEntry<I>;
  fields: F;
}

/**
 * Shared inventory component base for d20 rulesets: indexes equipped items into weapon sets and flat equipment slots
 * and exposes equipped items with their parsed field values.
 */
export default abstract class InventoryComponentBase<
  D extends { inventory: InventoryEntry<I>[] },
  I extends ViewEntity,
  F,
> extends CharacterComponent<D> {
  private readonly equipped: EquippedEntry<I, F>[] = [];

  private readonly inventory: InventoryData = {
    weaponsets: {},
  } as InventoryData;

  /** The stored field key holding an item's type. */
  protected abstract readonly itemTypeField: string;

  private rawItems: InventoryEntry<I>[] = [];

  /** Resolves an equipped item's target slot key from its type and worn location. */
  protected abstract getSlot(type: string | null, location: string): string | null;

  /** The weapon sets an equipped weapon entry belongs to (0-based). */
  protected abstract heldSets(entry: InventoryEntry<I>): number[];

  /** Reads the ruleset's structured field values from an item row. */
  protected abstract readItemFields(item: I): F;

  /** Indexes inventory entries into equipped list, weapon sets, and flat equipment slots. */
  override initialize({ inventory }: Pick<D, "inventory">) {
    this.rawItems = inventory;
    for (const entry of inventory) {
      if (entry.location === null) continue;

      const rawType = entry.item.fields[this.itemTypeField];
      const itemType = typeof rawType === "string" ? rawType : null;
      const slot = this.getSlot(itemType, entry.location);
      if (!slot) continue;

      const { fields: held } = entry.item;
      const fields = Object.fromEntries(
        Object.keys(held).map((field) => [field, OwnerValues.valuesOf(held, field).map(String).join(", ")]),
      );

      this.equipped.push({ entry, fields: this.readItemFields(entry.item) });
      if (itemType === "Weapon") {
        const slotKey = slot as "mainhand" | "offhand" | "twohanded";
        for (const set of this.heldSets(entry)) {
          const weaponSet = (this.inventory.weaponsets[String(set)] ??= {
            mainhand: null,
            offhand: null,
            twohanded: null,
          });
          weaponSet[slotKey] = { fields };
        }
      } else if (itemType !== "Armor" && itemType !== "Shield") {
        this.inventory[slot] = { fields };
      }
    }
  }

  /** The items the character has equipped in a slot, in inventory order, each with its parsed fields. */
  getEquipped(): EquippedEntry<I, F>[] {
    return this.equipped;
  }

  getFlatInventory(): InventoryEntry<I>[] {
    return this.rawItems;
  }

  getInventory(): InventoryData {
    return this.inventory;
  }
}
