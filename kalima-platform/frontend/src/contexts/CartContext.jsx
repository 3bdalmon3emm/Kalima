import React, { createContext, useContext, useState, useEffect } from 'react';
import useCartNetwork from '../hooks/cart/useCart';
import useAuth from '../hooks/auth/useAuth';
import useRole from '../hooks/useRole';

const CartContext = createContext(null);

export function CartProvider({ children }) {
  const { isAuthenticated } = useAuth();
  const { hasAdminAccess, isStudent, isParent } = useRole();
  const isStudentOrParent = isStudent || isParent;
  // this hook is only responsible for performing API calls; the provider
  // wraps its results with state and caching.
  const {
    getCart,
    addToCart,
    changeItemQuantity,
    clearCart: clearCartNetwork,
    getPaymentMethods,
    checkout: checkoutNetwork,
    removeFromCart: removeItemNetwork,
    applyCoupon: applyCouponNetwork,
    removeCoupon: removeCouponNetwork,
    updateCartItemRequiredFields: updateCartItemRequiredFieldsNetwork,
    updateCartItemRequiredFieldsImage: updateCartItemRequiredFieldsImageNetwork,
    setCartItemCover: setCartItemCoverNetwork,
    loading,
    error,
  } = useCartNetwork();

  const EMPTY_CART = { cart_items: [], design_items: [], subtotal: 0, discount: 0, cover_fees: 0, total: 0 };
  const [cart, setCart] = useState(EMPTY_CART);

  const normalizeCart = (raw) => {
    if (!raw) return EMPTY_CART;
    if (Array.isArray(raw.cart_items)) return { ...EMPTY_CART, ...raw };
    if (raw.data && Array.isArray(raw.data.cart_items)) return { ...EMPTY_CART, ...raw.data };
    if (raw.cart && Array.isArray(raw.cart.cart_items)) return { ...EMPTY_CART, ...raw.cart };
    if (Array.isArray(raw.items)) {
      return {
        ...EMPTY_CART,
        cart_items: raw.items,
        subtotal: raw.subtotal ?? 0,
        discount: raw.discount ?? 0,
        total: raw.total ?? 0,
      };
    }
    for (const key of Object.keys(raw)) {
      const nested = raw[key];
      if (nested && typeof nested === 'object' && Array.isArray(nested.cart_items)) {
        return { ...EMPTY_CART, ...nested };
      }
    }
    return EMPTY_CART;
  };

  const loadCart = async () => {
    try {
      const c = await getCart();
      setCart(normalizeCart(c));
    } catch (e) {
      console.error('failed to load cart', e);
      // Important: if backend returns 404/empty after checkout, context must still refresh to empty cart
      setCart(EMPTY_CART);
    }
  };

  useEffect(() => {
    if (isAuthenticated && !hasAdminAccess && !isStudentOrParent) {
      loadCart();
    } else {
      setCart(EMPTY_CART);
    }
  }, [isAuthenticated, hasAdminAccess, isStudentOrParent]);


  const removeItem = async id => {
    try {
      await removeItemNetwork(id);
      await loadCart();
    } catch (e) {
      console.error('failed remove item', e);
      loadCart();
    }
  };

  const addProductToCart = async (productId) => {
    await addToCart(productId);
    await loadCart();
  };

  const applyCoupon = async (itemId, code) => {
    await applyCouponNetwork(itemId, code);
    await loadCart();
  };

  const removeCoupon = async itemId => {
    await removeCouponNetwork(itemId);
    await loadCart();
  };

  const updateCartItemRequiredFields = async (itemId, data) => {
    await updateCartItemRequiredFieldsNetwork(itemId, data);
    await loadCart();
  };

  const clearCart = async () => {
    await clearCartNetwork();
    await loadCart();
  }

    const updateCartItemRequiredFieldsImage = async (itemId, reqFieldDefId, imageData) => {
        await updateCartItemRequiredFieldsImageNetwork(itemId, reqFieldDefId, imageData);
        await loadCart();
    }

    const setCartItemCover = async (itemId, choice) => {
        try {
            setCart(normalizeCart(await setCartItemCoverNetwork(itemId, choice)));
        } catch (e) {
            await loadCart();
            throw e;
        }
    };

    const trackPurchasePixel = (purchase) => {
        if (!purchase || typeof window === 'undefined' || !window.fbq) return;
        const reducedPrice = parseFloat(purchase.total || 0) * 0.75;
        window.fbq('track', 'Purchase', {
            value: Number(reducedPrice.toFixed(2)),
            currency: 'EGP'
        });
    };

    const checkout = async (formData) => {
        const result = await checkoutNetwork(formData);
        // Track the purchase
        if (result && result.purchase) {
            trackPurchasePixel(result.purchase);
        }
        return result;
    };

  const value = {
    cart,
    loading,
    error,
    loadCart,
    addToCart: addProductToCart,
    clearCart,
    removeFromCart: removeItem,
    applyCoupon,
    removeCoupon,
    updateCartItemRequiredFields,
    updateCartItemRequiredFieldsImage,
    setCartItemCover,
    checkout,
    getPaymentMethods,
  };

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart() {
  const ctx = useContext(CartContext);
  if (!ctx) {
    throw new Error('useCart must be used within a CartProvider');
  }
  return ctx;
}
