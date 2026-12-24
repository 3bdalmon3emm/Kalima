import React, { useMemo, useState } from 'react';
import { ShoppingBag, TicketCheck, Plus, Minus, Trash2, Loader2 } from 'lucide-react';
import LoadingSpinner from '@/components/ui/loading-spinner';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetFooter,
} from '@/components/ui/sheet';
import { AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction, } from '@/components/ui/alert-dialog';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { useNavigate } from 'react-router-dom';
import { getBaseUrl } from '@/lib/storeUtils';
import { useCart } from '@/contexts/CartContext';
import RemoveItemWarning from './RemoveItemWarning';
import { toast } from 'sonner';

export default function CartPreview({ open, onOpenChange, cart, onViewFullCart }) {
  const { t, i18n } = useTranslation('cart');
  const navigate = useNavigate();
  const baseURL = useMemo(() => getBaseUrl(), []);
  const { removeFromCart, clearCart, loading } = useCart();
  const [clearDialogOpen, setClearDialogOpen] = useState(false);
  const [itemToRemove, setItemToRemove] = useState(null);
  const [isClearingCart, setIsClearingCart] = useState(false);

  const onContinueShopping = () => {
    onOpenChange(false);
    navigate('/market');
  }


  const handleRemoveItem = async (itemId) => {
    try {
      await removeFromCart(itemId);
      setItemToRemove(null);
    } catch (error) {
      console.error('Failed to remove item:', error);
    }
  };

  const handleClearCart = async () => {
    if (isClearingCart) return;
    try {
      setIsClearingCart(true);
      await clearCart();
      setClearDialogOpen(false);
      onOpenChange(false);
      toast.success(t('clearCartSuccess', 'Cart cleared successfully'));
    } catch (error) {
      console.error('Failed to clear cart:', error);
      toast.error(t('clearCartFailed', 'Failed to clear cart. Please try again.'));
    } finally {
      setIsClearingCart(false);
    }
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side={i18n.language === 'ar' ? 'left' : 'right'} className="w-full sm:max-w-md p-0 flex flex-col">
        <SheetHeader className="px-6 py-4">
          <div className="flex items-center justify-between">
            <SheetTitle className="text-xl font-bold">
              {t('previewTitle', { count: cart.cart_items.length })}
            </SheetTitle>
            {cart?.cart_items?.length > 0 && (
              <Button
                onClick={() => setClearDialogOpen(true)}
                variant="outline"
                size="sm"
                className={"text-destructive border-destructive/30 hover:text-destructive hover:bg-destructive/10 gap-1.5 px-3 h-8" + (i18n.language === 'ar' ? ' ml-5' : ' mr-5')}
                data-testid="cart-preview-clear-cart-button"
                title={t('clearCart', 'Clear Cart')}
                disabled={isClearingCart}
              >
                <Trash2 className="w-4 h-4" />
                <span className="hidden sm:inline text-xs font-medium">{t('clearCart', 'Clear Cart')}</span>
              </Button>
            )}
          </div>
          <SheetDescription className="sr-only">
            {t('previewDescription')}
          </SheetDescription>
        </SheetHeader>

        {cart?.cart_items?.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
            <div className="w-20 h-20 rounded-full flex items-center justify-center mb-4">
              <ShoppingBag className="w-10 h-10 text-muted-foreground" />
            </div>
            <h3 className="text-lg font-semibold mb-2">{t('empty')}</h3>
            <p className="text-sm text-muted-foreground mb-6">
              {t('emptyHint')}
            </p>
            <Button
              onClick={() => onContinueShopping()}
              variant='secondary'
              data-testid="cart-preview-empty-shopping-button"
            >
              {t('goShopping')}
            </Button>
          </div>
        ) : (
          <>
            <div className="flex-1 overflow-y-auto px-6 py-4">
              <div className="space-y-4">
                {cart?.cart_items?.map((item) => (
                  <div key={item.id} className="flex gap-4 pb-4 border-b last:border-0">
                    <div className="w-20 h-20 shrink-0 rounded-lg overflow-hidden">
                      <img
                        src={
                          item?.products?.thumbnail_image?.url
                            ? new URL(item.products.thumbnail_image.url, baseURL).toString()
                            : 'https://via.placeholder.com/150'
                        }
                        alt={item?.products?.title}
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="flex-1 min-w-0">
                      <h4 className="text-sm font-semibold mb-1">
                        {item?.products?.title}
                      </h4>
                      <p className="text-xs text-muted-foreground mb-2">
                        {item?.products?.description}
                      </p>
                      <div className="flex items-center justify-between mb-2">
                        <div className="text-sm">
                          <span className="font-semibold">
                            {item?.final_price}{t('L.E')}
                          </span>
                        </div>
                        {item?.coupons &&
                          <div className='flex justify-center items-center gap-1'>
                            <TicketCheck className={`w-5 h-5 text-success scale-x-[${i18n.language === 'ar' ? '-1' : '1'}]`} />
                            <span className="text-xs text-success">
                              {item?.coupons?.discount_percentage != 0 && `${item?.coupons?.discount_percentage}%`}
                              {item?.coupons?.discount_amount != 0 && `${item?.coupons?.discount_amount} ${t('L.E')}`}
                            </span>
                          </div>
                        }
                        {/* Remove Item Button */}
                        <Button
                          onClick={() => setItemToRemove(item.id)}
                          variant="ghost"
                          size="sm"
                          className="text-destructive hover:text-destructive hover:bg-destructive/10 p-1 h-auto"
                          data-testid={`cart-preview-remove-${item.id}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <SheetFooter className="px-6 py-4 space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium">{t('subtotal')}</span>
                <span className="text-xl font-bold">{cart?.subtotal}{t('L.E')}</span>
              </div>

              <p className="text-xs text-muted-foreground text-center">
                {t('shippingCalculatedNext')}
              </p>

              <div className="space-y-2 flex flex-col">
                <Button
                  onClick={onViewFullCart}
                  variant='default'
                  data-testid="cart-preview-view-cart-button"
                >
                  {t('viewFullCart')}
                </Button>
                <Button
                  onClick={onContinueShopping}
                  variant='outline'
                  data-testid="cart-preview-continue-shopping-button"
                >
                  {t('continueShopping')}
                </Button>
              </div>
            </SheetFooter>
            {loading && (<div className="absolute inset-0 flex items-center justify-center bg-background/80 z-10" data-testid="cart-preview-loading-overlay" style={{ display: loading ? 'flex' : 'none' }}>
              <LoadingSpinner />
            </div>)}
          </>
        )}
      </SheetContent>

      {/* Remove Item Confirmation Dialog */}
      <AlertDialog open={!!itemToRemove} onOpenChange={(open) => !open && setItemToRemove(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('confirmDeleteTitle', 'Delete item')}</AlertDialogTitle>
            <AlertDialogDescription>
              <RemoveItemWarning cartItems={cart?.cart_items} itemId={itemToRemove} />
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="cart-preview-remove-cancel">
              {t('cancel', 'Cancel')}
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() => itemToRemove && handleRemoveItem(itemToRemove)}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              data-testid="cart-preview-remove-confirm"
            >
              {t('delete', 'Delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Clear Cart Confirmation Dialog */}
      <AlertDialog open={clearDialogOpen} onOpenChange={setClearDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('clearCartTitle', 'Clear Cart')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('clearCartDescription', 'Are you sure you want to remove all items from your cart? This action cannot be undone.')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="cart-preview-clear-cancel">
              {t('cancel', 'Cancel')}
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={handleClearCart}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              data-testid="cart-preview-clear-confirm"
              disabled={isClearingCart}
            >
              {isClearingCart ? (
                <span className="inline-flex items-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  {t('clearingCart', 'Clearing...')}
                </span>
              ) : t('clearCart', 'Clear Cart')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Sheet>
  );
}