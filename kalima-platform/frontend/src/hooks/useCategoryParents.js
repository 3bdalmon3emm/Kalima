import { useMemo } from "react";
import { useCategories } from "./useCategories";
import { categoryOptions } from "@/lib/categoryTree";

export default function useCategoryParents(isOpen, category) {
  const { categories, loading } = useCategories({ enabled: isOpen, includeArchived: true });
  const validParents = useMemo(
    () => categoryOptions(categories, category?.id),
    [categories, category?.id],
  );
  return { validParents, allCategoriesDisabled: loading || !categories.length };
}
