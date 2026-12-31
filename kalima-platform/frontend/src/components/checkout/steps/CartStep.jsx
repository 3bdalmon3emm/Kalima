import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import CartHeader from '@/components/cart/CartHeader';
import CartItemsTable from '@/components/cart/CartItemsTable';
import CartOrderSummary from '@/components/cart/CartOrderSummary';
import CoverSummaryDialog from '@/components/cart/CoverSummaryDialog';
import { useCart } from '@/contexts/CartContext';
import { hasCoverDecisions } from '@/lib/covers';
import { getBaseUrl } from '@/lib/storeUtils';

export default function CartStep({ onProceed }) {
    const { t } = useTranslation('cart');
    const {
        cart,
        removeFromCart,
        applyCoupon,
        removeCoupon,
        updateCartItemRequiredFields,
        updateCartItemRequiredFieldsImage,
        setCartItemCover
    } = useCart();
    const [confirmingCovers, setConfirmingCovers] = useState(false);
    // Booklets whose customer asked for a design of the order but not yet which one.
    const [pickingDesign, setPickingDesign] = useState([]);

    const handlePickingDesignChange = useCallback((itemId, isPicking) => {
        setPickingDesign((ids) => {
            const rest = ids.filter((id) => id !== itemId);
            return isPicking ? [...rest, itemId] : rest;
        });
    }, []);

    const handleProceed = () => {
        if (pickingDesign.length > 0) {
            toast.error(t('cover.chooseDesignFirst'));
            window.dispatchEvent(new CustomEvent('highlight-missing-fields'));
            document
                .querySelector(`[data-testid="cover-choice-${pickingDesign[0]}"]`)
                ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            return;
        }
        if (hasCoverDecisions(cart?.cart_items)) setConfirmingCovers(true);
        else onProceed();
    };

    useEffect(() => {
        window.scrollTo(0, 0);
    }, []);

    return (
        <div className="w-full">
            {/* Header */}
            <CartHeader itemCount={cart?.cart_items?.length} />

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
                {/* Cart Items */}
                <div className="lg:col-span-2">
                    <CartItemsTable
                        cartItems={cart?.cart_items}
                        removeFromCart={removeFromCart}
                        applyCoupon={applyCoupon}
                        removeCoupon={removeCoupon}
                        updateCartItemRequiredFields={updateCartItemRequiredFields}
                        updateCartItemRequiredFieldsImage={updateCartItemRequiredFieldsImage}
                        setCartItemCover={setCartItemCover}
                        designItems={cart?.design_items}
                        coverFee={cart?.cover_change_fee}
                        onPickingDesignChange={handlePickingDesignChange}
                    />
                </div>

                {/* Order Summary */}
                <div className="lg:col-span-1">
                    <CartOrderSummary
                        subtotal={cart?.subtotal}
                        discount={cart?.discount}
                        coverFees={cart?.cover_fees}
                        total={cart?.total}
                        isCartItemsRequiredFieldsFilled={cart?.cart_items?.every(item => item.required_fields_filled)}
                        onProceed={handleProceed}
                    />
                </div>
            </div>

            <CoverSummaryDialog
                open={confirmingCovers}
                onOpenChange={setConfirmingCovers}
                cart={cart}
                baseURL={getBaseUrl()}
                onConfirm={onProceed}
            />
        </div>
    );
}
