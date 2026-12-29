import { useTranslation } from "react-i18next";
import { ArrowLeft, ChevronRight, LayoutGrid } from "lucide-react";
import { cn } from "@/lib/utils";
import { findCategoryPath, getSubCategories } from "@/lib/categoryTree";

/**
 * Phone version of the category tree: one level at a time, so the names keep
 * the full width however deep the categories go.
 */
export default function MobileCategoryPicker({ categories, selectedId, onSelect }) {
  const { t } = useTranslation("market");

  // A category without subcategories stays highlighted among its siblings.
  const path = findCategoryPath(categories, selectedId);
  const openPath = getSubCategories(path.at(-1)).length > 0 ? path : path.slice(0, -1);
  const open = openPath.at(-1);
  const options = open
    ? getSubCategories(open)
    : categories.filter((cat) => !cat.parent_id && !cat.parent);

  return (
    <div className="rounded-xl border border-border overflow-hidden" data-testid="market-mobile-categories">
      <div className="flex items-center gap-2 bg-muted/60 px-3 py-2.5">
        {open ? (
          <button
            type="button"
            onClick={() => onSelect(openPath.at(-2)?.id ?? null)}
            className="flex items-center justify-center h-8 w-8 shrink-0 rounded-full bg-background border border-border"
            aria-label={t("sidebar.back")}
            data-testid="market-mobile-categories-back"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
        ) : (
          <LayoutGrid className="h-4 w-4 shrink-0 text-muted-foreground" />
        )}
        <span className="font-semibold text-sm truncate">
          {open?.title ?? t("sidebar.browse")}
        </span>
      </div>

      <div className="max-h-72 overflow-y-auto divide-y divide-border">
        {options.map((category) => {
          const isSelected = String(category.id) === String(selectedId);
          return (
            <button
              key={category.id}
              type="button"
              onClick={() => onSelect(category.id)}
              className={cn(
                "flex items-center justify-between gap-3 w-full px-4 py-3 text-sm font-medium text-start",
                isSelected ? "bg-primary text-primary-foreground" : "hover:bg-muted",
              )}
              data-testid={`market-mobile-category-${category.id}`}
            >
              <span>{category.title}</span>
              {getSubCategories(category).length > 0 && (
                <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
