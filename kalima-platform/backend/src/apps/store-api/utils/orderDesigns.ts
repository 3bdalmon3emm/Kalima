/** The design side of an order: which lines wait for a finished design. */

export type OrderDesignItem = {
  id: number;
  is_deleted?: boolean | null;
  is_design?: boolean | null;
  cover_mode?: string | null;
  design_item_id?: number | null;
  final_design_key?: string | null;
};

/**
 * Lines the designer has to deliver: every booklet whose cover changes, and
 * every design that no booklet of the order uses.
 */
export function itemsNeedingDesign<T extends OrderDesignItem>(items: T[]): T[] {
  const active = items.filter((i) => !i.is_deleted);
  const used = new Set(
    active.filter((i) => i.cover_mode === "order_design").map((i) => i.design_item_id),
  );
  return active.filter((i) => (i.is_design ? !used.has(i.id) : !!i.cover_mode));
}

/** null when the order has no designs. */
export function designStatusOf(items: OrderDesignItem[]): "pending" | "done" | null {
  const needed = itemsNeedingDesign(items);
  if (needed.length === 0) return null;
  return needed.every((i) => i.final_design_key) ? "done" : "pending";
}
