import React, { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import HeroSection from "@/components/MarketPage/HeroSection";
import CategorySidebar from "@/components/MarketPage/CategorySidebar";
import ProductGrid from "@/components/MarketPage/ProductGrid";
import { useProducts } from "@/hooks/useProducts";
import { useCategories } from "@/hooks/useCategories";
import { ChevronRight, ShieldAlert } from "lucide-react";
import useAuth from "@/hooks/auth/useAuth";
import useRole from "@/hooks/useRole";
import { cn } from "@/lib/utils";
import { findCategoryPath, getSubCategories } from "@/lib/categoryTree";

export default function MarketPage() {
  const { t } = useTranslation(["market", "product"]);
  const { isAuthenticated } = useAuth();
  const { hasStoreAccess, isConfirmed } = useRole();

  // Blocking logic: must have store access AND be confirmed if authenticated
  const isPurchaseBlocked = !hasStoreAccess || (isAuthenticated && !isConfirmed);

  React.useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  const {
    products,
    pagination,
    loading: productsLoading,
    filters,
    setSearch,
    setCategory,
    setPage,
  } = useProducts();

  const { categories, loading: categoriesLoading } = useCategories();

  const selectedPath = findCategoryPath(categories, filters.category_id);
  const currentPills = getSubCategories(selectedPath.at(-1));

  const handleCategorySelect = (id) => {
    setCategory(id);
    // If it's a new root selection from sidebar, we should scroll or just let it update.
  };

  return (
    <>
      {/* Hero / Search */}
      <HeroSection onSearch={setSearch} />

      <div className="container pb-16">
        {/* Pending Review Banner */}
        {isPurchaseBlocked && (
          <div
            className="flex items-start gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-700 dark:text-amber-400 mb-8"
            data-testid="product-actions-pending-review-banner"
          >
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <p className="leading-relaxed">
              {t("actions.pendingReview", { ns: "product", defaultValue: "Your account is pending admin review. You can browse freely but cannot make purchases until your account is approved." })}
            </p>
          </div>
        )}

        <div className="flex flex-col md:flex-row gap-8 md:gap-10">
          {/* Sidebar */}
          <CategorySidebar
            categories={categories}
            selectedId={filters.category_id}
            onSelect={handleCategorySelect}
            loading={categoriesLoading}
          />

          {/* Product grid + pagination */}
          <div className="flex-1 min-w-0">
            {/* Navigation Header / Pills */}
            <div className="flex flex-col gap-4 mb-6">
              {/* Path to the chosen category; every step can be clicked */}
              {selectedPath.length > 0 && (
                <nav
                  className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-sm text-muted-foreground"
                  data-testid="market-category-path"
                >
                  <button
                    onClick={() => setCategory(null)}
                    className="hover:text-foreground transition-colors"
                  >
                    {t("sidebar.allCategories")}
                  </button>
                  {selectedPath.map((category, i) => (
                    <React.Fragment key={category.id}>
                      <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                      {i === selectedPath.length - 1 ? (
                        <span className="font-semibold text-foreground">{category.title}</span>
                      ) : (
                        <button
                          onClick={() => setCategory(category.id)}
                          className="hover:text-foreground transition-colors"
                        >
                          {category.title}
                        </button>
                      )}
                    </React.Fragment>
                  ))}
                </nav>
              )}

              {/* Subcategory Pills */}
              {currentPills.length > 0 && (
                <div className="hidden md:flex items-center gap-2 overflow-x-auto pb-2 scrollbar-hide">
                  {currentPills.map((child) => (
                    <button
                      key={child.id}
                      onClick={() => setCategory(child.id)}
                      className={cn(
                        "px-4 py-2 rounded-full text-sm font-medium whitespace-nowrap transition-colors",
                        filters.category_id === child.id
                          ? "bg-primary text-primary-foreground"
                          : "bg-muted text-foreground hover:bg-muted/80",
                      )}
                      data-testid={`market-child-category-${child.id}`}
                    >
                      {child.title ?? child.name}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <ProductGrid
              products={products}
              loading={productsLoading}
              pagination={pagination}
              onPageChange={setPage}
            />
          </div>
        </div>
      </div>

      {/* Promo banner stays below */}
      {/* <PromoBanner /> */}
    </>
  );
}
