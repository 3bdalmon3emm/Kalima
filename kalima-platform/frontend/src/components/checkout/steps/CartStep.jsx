import React, { useEffect, useState } from 'react';
import CartHeader from '@/components/cart/CartHeader';
import CartItemsTable from '@/components/cart/CartItemsTable';
import CartOrderSummary from '@/components/cart/CartOrderSummary';
import CoverSummaryDialog from '@/components/cart/CoverSummaryDialog';
import { useCart } from '@/contexts/CartContext';
import { hasCoverDecisions } from '@/lib/covers';
import { getBaseUrl } from '@/lib/storeUtils';

export default function CartStep({ onProceed }) {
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
                        onProceed={() => (hasCoverDecisions(cart?.cart_items) ? setConfirmingCovers(true) : onProceed())}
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
