import { useEffect, useState } from "react";
import useApiMutation from "./useApiMutation";
import { buildCategoryTree } from "@/lib/categoryTree";

export function useCategories({ enabled = true, includeArchived = false } = {}) {
  const [categories, setCategories] = useState([]);
  const { mutate } = useApiMutation();
  const [loading, setLoading] = useState(enabled);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    setLoading(true);
    setCategories([]);
    mutate({
      endpoint: includeArchived ? "/categories/hierarchy/all" : "/categories/hierarchy",
      method: "get",
    }).then(({ data }) => {
      if (!cancelled) setCategories(buildCategoryTree(data));
    }).catch(error => {
      console.error("Failed to fetch categories:", error);
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, [enabled, includeArchived, mutate]);

  return { categories, loading };
}
