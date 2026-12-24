// Booklet covers and design products inside a cart.

export const isDesignProduct = (item) => !!item?.products?.is_design_product;

/** "Design 2", or null for anything that is not a design. */
export const designLabel = (item, t) =>
    item?.design_number ? t('cart:cover.designNumber', { number: item.design_number }) : null;

/** The booklets of the cart whose cover uses this design. */
export const bookletsUsingDesign = (cartItems, designItemId) =>
    (cartItems || []).filter(
        (item) => item.cover?.mode === 'order_design' && item.cover.design_item_id === designItemId
    );

/** True when the order has something to confirm about its covers. */
export const hasCoverDecisions = (cartItems) =>
    (cartItems || []).some((item) => isDesignProduct(item) || item.cover);

// The cover goes to print, so it is sent as is and may be bigger than the other
// images. Matches the backend limit.
export const MAX_COVER_BYTES = 25 * 1024 * 1024;

// ─── Orders ──────────────────────────────────────────────────────────────

export const activeItems = (order) => (order?.purchase_items || []).filter((i) => !i.is_deleted && !i.deleted_at);

export const canChangeCover = (item) =>
    !item.is_design && (!!item.cover_mode || (item.products?.product_required_fields?.length ?? 0) > 0);

export const isCoverRequired = (item) =>
    (item.products?.product_required_fields || []).some((f) => f.is_required);

/** The customer's own cover image of an order item, if any. */
export const customerCoverOf = (item) =>
    (item.purchase_item_required_fields || []).find(
        (f) => f.required_field_definitions?.is_design && f.required_field_definitions.field_type === 'image'
    )?.value || null;

/** Same rule as the backend: changed booklets, and designs no booklet uses. */
export const itemsNeedingDesign = (order) => {
    const items = activeItems(order);
    const used = new Set(items.filter((i) => i.cover_mode === 'order_design').map((i) => i.design_item_id));
    return items.filter((i) => (i.is_design ? !used.has(i.id) : !!i.cover_mode));
};

export const DESIGN_STATUS_CLASS = {
    pending: 'bg-highlight/10 text-highlight border-highlight/50',
    done: 'bg-success/20 text-success border-success/50',
};
