import { z } from "zod";

import {
  type EntityForm,
  type Fields,
  type FieldsWrite,
  OwnerValues,
  type PartialFieldValues,
} from "@/engine/core/fields/index.ts";
import type { EntityRecord, EntityWrite } from "@/engine/core/module/index.ts";
import RulesError from "@/engine/core/RulesError.ts";
import type { KindRows, ViewEntity } from "@/engine/core/view/index.ts";
import { isOneOf } from "@/shared/isOneOf.ts";

import CustomizationPageEntity from "./CustomizationPageEntity.ts";
import type { FormBody } from "./RulesetEntity.ts";

/** The form fields `ItemEntityBase` reads off an item's parsed form. */
interface ItemFormGiven {
  madeFrom?: string | null;
  slot?: string | null;
  template?: boolean;
  type?: string | null;
}

/** A variant of an item, as its form sends it. */
interface VariantBody {
  description?: string | null;
  name: string;
}

/** What a ruleset's item entity tells `ItemEntityBase` about its field keys, template types, and variant limit. */
export interface ItemEntityConfig {
  isTemplateField: string;
  maxVariants: number;
  slotField: string;
  templateTypes: readonly [string, ...string[]];
  typeField: string;
}

/**
 * Shared item entity logic across rulesets: template validation, field inheritance overrides, duplicate/variant plans,
 * template deletion/retype copy checks, and placement description.
 */
export default abstract class ItemEntityBase<
  V extends KindRows<V> & { items: ViewEntity },
  S extends Fields,
  P,
> extends CustomizationPageEntity<V, "items", S> {
  /** Its templates, a duplicate, variants. */
  protected static override readonly copies = true;

  /** The ruleset's item field keys, template types, and variant limit. */
  protected abstract readonly itemConfig: ItemEntityConfig;

  override readonly type = "items";

  /** Describes how a character carrying `item` (with inherited fields) can place it. */
  protected abstract describePlacement(item: V["items"]): P;

  /** Looks up an item in the ruleset's view by id. */
  protected abstract findItem(id: string): V["items"] | undefined;

  /** Whether the ruleset's view shows an item of `id`. */
  protected abstract hasItem(id: string): boolean;

  /** The single location forced by `type`, if any (e.g. body armor's torso, shield's off hand). */
  protected abstract slotOfType(type: string | null): string | undefined;

  /** Refuses a template's form (`checkTemplate`), or an item's based on a template (`checkTemplateOf`). */
  protected override checkForm(_body: FormBody, given: PartialFieldValues<S>, item?: V["items"]) {
    const read = this.readGiven(given);
    if (item ? this.isTemplate(item) : read.template) this.checkTemplate(read, item);
    else this.checkTemplateOf(read, item);
  }

  /**
   * The fields saving an item writes: its form fields over those it keeps, stripped to overrides against its template
   * so inherited fields continue reading off the template.
   */
  protected override fieldsWrite(
    _body: FormBody,
    given: PartialFieldValues<S>,
    item?: V["items"],
    keptFrom: V["items"] | undefined = item,
  ): FieldsWrite | undefined {
    const fields = this.formFields(given, item, keptFrom);
    const templateId = this.templateIdOf(this.readGiven(given), item);
    const template = templateId ? this.templateValuesOf(templateId) : OwnerValues.NONE;
    return fields && this.fields.toOverrides(fields, this.fields.read(template));
  }

  /**
   * The fields a form writes (none when it gives none), over those the item keeps: its slot always resolved (`"Other"`
   * for none, a template type's own slot when forced), and template status immutable on edits.
   */
  protected override formFields(
    given: PartialFieldValues<S>,
    item?: V["items"],
    keptFrom: V["items"] | undefined = item,
  ) {
    if (this.fields.formNames.every((key) => given[key] === undefined)) return undefined;
    const read = this.readGiven(given);
    const slotGiven = read.slot === undefined ? undefined : read.slot || null;
    const slot = this.slotOf({ slot: slotGiven, type: this.typeOf(read, item) });
    const values = {
      ...given,
      ...(slot !== undefined && { slot }),
      ...(item && { template: undefined }),
    } as PartialFieldValues<S>;
    if (!keptFrom) return super.formFields(values);
    const madeFrom = this.templateIdOf(read, item) ?? undefined;
    return this.fields.merge(
      this.fieldsOf({ fields: keptFrom.fields, links: { ...keptFrom.links, madeFrom } }),
      values,
    );
  }

  /** An item's requirements: its template's proficiency before its own. */
  protected override requirementsOf(item: V["items"]) {
    const { own: requirements, template: proficiency } = this.rulesetData.templateRequirements("items", item);
    return [...proficiency, ...requirements];
  }

  /** An item as its page shows it, with where a character carrying it can place it (`placement`). */
  override describe(id: string) {
    return {
      ...super.describe(id),
      placement: this.describePlacement(this.rulesetData.withInheritedFields(this.type, this.find(id))),
    };
  }

  /** The ruleset's templates of a type (`type`; every type's without one), refused for non-template item types. */
  override openTemplates(type?: string) {
    const { isTemplateField, templateTypes, typeField } = this.itemConfig;
    const parsed = RulesError.parse(z.enum(templateTypes).optional(), type, ["type"]);
    return { filters: this.filtersOf({ [isTemplateField]: true, [typeField]: parsed }) };
  }

  /** Deleting an item, plus a copy guard when deleting a template that still has items based on it. */
  override planDelete(itemId: string) {
    const plan = super.planDelete(itemId);
    const copies = this.isTemplate(plan.entity)
      ? {
          check(made: unknown[]) {
            if (made.length > 0)
              throw new RulesError("conflict", "Cannot delete a template item that has copies referencing it");
          },
          filters: this.copiesOf(plan.entity),
        }
      : undefined;
    return { ...plan, copies };
  }

  /** A duplicate of an item (`sourceId`), pointing at the same template and copying customizations unless templated. */
  override planDuplicate(sourceId: string, body: EntityForm) {
    const { isTemplateField } = this.itemConfig;
    const source = this.findSource(sourceId);
    const form = {
      ...body,
      fields: { ...body.fields, [isTemplateField]: false },
      links: { ...body.links, madeFrom: this.templateOf(source) ?? null },
    };
    const plan = this.planCreate(form);
    if (this.isTemplate(source)) return plan;
    const { body: read, given } = this.readForm(form);
    const written = this.fieldsWrite(read, given, undefined, source);
    return {
      ...plan,
      copyCustomizationsFrom: source.id,
      row: { ...plan.row, fields: { ...source.fields, ...plan.row.fields, ...written?.fields } },
    };
  }

  /** Editing an item, plus a copy guard when a template's type changes while copies of another type exist. */
  override planEdit(itemId: string, form: EntityForm) {
    const plan = super.planEdit(itemId, form);
    const { entity: item } = plan;
    const { typeField } = this.itemConfig;
    const type = this.typeOf(this.readGiven(this.readForm(form, item).given), item);
    const copies =
      this.isTemplate(item) && type !== this.storedTypeOf(item)
        ? {
            check: (copies: EntityRecord[]) => {
              const made = copies.filter((copy) => (copy.fields[typeField] ?? null) !== type);
              if (made.length === 0) return;
              const template = `the ${this.storedTypeOf(item) ?? "None"} template "${item.name}"`;
              throw new RulesError(
                "unprocessable",
                `Can't change ${template} to ${type ?? "None"} while items are made from it: ${this.listCopies(made)}`,
              );
            },
            filters: this.copiesOf(item),
          }
        : undefined;
    return { ...plan, copies };
  }

  /** An item's variants (`variants`, of `sourceId`), bounded by the ruleset's `maxVariants` limit. */
  override planVariants(sourceId: string, variants: VariantBody[]) {
    const { isTemplateField, maxVariants, slotField, typeField } = this.itemConfig;
    RulesError.parse(z.array(z.unknown()).max(maxVariants), variants, ["variants"]);

    const source = this.findSource(sourceId);
    const template = this.isTemplate(source);
    const type = this.storedTypeOf(source);
    const sourceSlot = source.fields[slotField];
    const slot = typeof sourceSlot === "string" ? sourceSlot : null;
    const fields = {
      ...(template ? {} : source.fields),
      [typeField]: type,
      [slotField]: this.slotOf({ slot, type }) ?? null,
      [isTemplateField]: false,
    };
    return {
      copyCustomizationsFrom: template ? undefined : source.id,
      rows: variants.map((variant): EntityWrite => ({
        name: variant.name,
        description: variant.description,
        fields,
        links: { madeFrom: this.templateOf(source) ?? null },
      })),
      source,
    };
  }

  /** Refuses a template made from another item, or of a type that cannot be templated. */
  private checkTemplate(given: ItemFormGiven, template?: V["items"]) {
    const { templateTypes } = this.itemConfig;
    if (given.madeFrom) throw new RulesError("unprocessable", "Template items cannot have a source item");
    const type = this.typeOf(given, template);
    if ((!template || type !== this.storedTypeOf(template)) && !isOneOf(type, templateTypes)) {
      throw new RulesError(
        "unprocessable",
        `Item type ${type ?? "None"} can't be a template: only ${templateTypes.join(", ")} can`,
      );
    }
  }

  /** Refuses an item based on anything other than a template of its own type. */
  private checkTemplateOf(given: ItemFormGiven, item?: V["items"]) {
    const { templateTypes } = this.itemConfig;
    const templateId = this.templateIdOf(given, item);
    if (!templateId) return;

    const template = this.findItem(templateId);
    if (!template || !this.isTemplate(template))
      throw new RulesError("unprocessable", "Source item is not a template of this ruleset");
    const type = this.typeOf(given, item);
    const templateType = this.storedTypeOf(template);
    if (templateType !== type || !isOneOf(type, templateTypes)) {
      throw new RulesError(
        "unprocessable",
        `Item type ${type ?? "None"} can't be based on the ${templateType ?? "None"} template "${template.name}"`,
      );
    }
  }

  /** What the server reads a template's copies with: the items naming it by its id or an equivalent source id. */
  private copiesOf(template: V["items"]) {
    return this.filtersOf({ madeFrom: this.rulesetData.cow.getEquivalentIds(template.id) });
  }

  /** The item a duplicate or variants are made from, as the view has it: refused when missing. */
  private findSource(itemId: string) {
    const item = this.findItem(itemId);
    if (!item) throw new RulesError("not-found", "Source item not found in this ruleset");
    return item;
  }

  /** Whether an item row is marked as a template. */
  private isTemplate(item: V["items"]): boolean {
    return item.fields[this.itemConfig.isTemplateField] === true;
  }

  /** Lists copies visible in the view by name, counting any copies in child rulesets anonymously. */
  private listCopies(copies: Pick<EntityRecord, "id" | "name">[]) {
    const [named, ...shown] = copies.filter((copy) => this.hasItem(copy.id));
    const elsewhere = copies.length - shown.length - (named ? 1 : 0);
    const more = shown.length > 0 ? ` and ${shown.length} more` : "";
    return [
      ...(named ? [`"${named.name}"${more}`] : []),
      ...(elsewhere > 0 ? [`${elsewhere} in rulesets built on this one`] : []),
    ].join(", and ");
  }

  /** Reads the shared item form fields off a parsed ruleset form. */
  private readGiven(given: PartialFieldValues<S>): ItemFormGiven {
    return given as ItemFormGiven;
  }

  /** Resolves an item's slot from its forced type location or its form value (`"Other"` for `null`). */
  private slotOf(item: { slot?: string | null; type?: string | null }): string | undefined {
    return this.slotOfType(item.type ?? null) ?? (item.slot === null ? "Other" : item.slot);
  }

  /** The item's stored type string, or `null` when absent. */
  private storedTypeOf(item: V["items"]): string | null {
    const value = item.fields[this.itemConfig.typeField];
    return typeof value === "string" ? value : null;
  }

  /** The template id saved with an item: `null` for an edited template, otherwise form value or existing link. */
  private templateIdOf(given: ItemFormGiven, item?: V["items"]) {
    if (item && this.isTemplate(item)) return null;
    return given.madeFrom === undefined ? (item?.links.madeFrom ?? null) : given.madeFrom;
  }

  /** The template an item made from `item` points at: `item` itself when it's a template, or its own template. */
  private templateOf(item: V["items"]) {
    return this.isTemplate(item) ? item.id : item.links.madeFrom;
  }

  /** A template's own fields and links, or `OwnerValues.NONE` when absent from the view. */
  private templateValuesOf(templateId: string) {
    return this.findItem(templateId) ?? OwnerValues.NONE;
  }

  /** The item type saved by a form: the form's (`null` when empty), or the existing item's type. */
  private typeOf(given: ItemFormGiven, item?: V["items"]): string | null {
    if (given.type === undefined) return item ? this.storedTypeOf(item) : null;
    return given.type || null;
  }
}
