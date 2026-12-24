/* eslint-disable react/prop-types */
import { useTranslation } from 'react-i18next';
import { bookletsUsingDesign } from '@/lib/covers';

/** Text of the remove dialog: names the booklets that use a design. */
export default function RemoveItemWarning({ cartItems, itemId }) {
    const { t } = useTranslation('cart');
    const booklets = bookletsUsingDesign(cartItems, itemId);
    if (booklets.length === 0) return t('confirmDeleteDesc');
    return t('cover.removeDesignWarning', { booklets: booklets.map((b) => b.products?.title).join('، ') });
}
