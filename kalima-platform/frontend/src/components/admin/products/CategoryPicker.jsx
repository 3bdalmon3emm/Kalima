import { useTranslation } from "react-i18next";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useCategories } from "@/hooks/useCategories";

export default function CategoryPicker({ value, onChange, disabled, testId }) {
  const { t, i18n } = useTranslation("admin");
  const { categories, loading } = useCategories();
  const levels = [];
  const path = [];

  function findPath(nodes) {
    for (const node of nodes) {
      path.push(node);
      if (node.id === value?.id || findPath(node.sub_categories)) return true;
      path.pop();
    }
    return false;
  }

  if (value) findPath(categories);
  let options = categories;
  for (let index = 0; index <= path.length; index++) {
    if (index && !options.length) break;
    const choices = options;
    const level = ["root", "child", "grandchild"][index] ?? index + 1;
    levels.push(
      <Select
        key={path[index - 1]?.id ?? "root"}
        dir={i18n.dir()}
        value={String(path[index]?.id ?? "")}
        // The select reports an empty value while its options load; that is not a choice.
        onValueChange={id => {
          const picked = choices.find(node => String(node.id) === id);
          if (picked) onChange(picked);
        }}
        disabled={disabled || loading || !choices.length}
      >
        <SelectTrigger className="w-full" data-testid={`${testId}-${level}-select`}>
          <SelectValue placeholder={t(index ? "products.detail.selectChildCategory" : "products.detail.selectCategory")} />
        </SelectTrigger>
        <SelectContent>
          {choices.map(node => (
            <SelectItem key={node.id} value={String(node.id)}>{node.title}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
    options = path[index]?.sub_categories ?? [];
  }
  return <div className="flex flex-1 flex-col gap-2">{levels}</div>;
}
