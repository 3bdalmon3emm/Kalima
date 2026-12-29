// Link by ID independently of row order. Hidden parents hide their whole branch.
export function buildCategoryTree(rows) {
  const nodes = new Map(rows.map(row => [row.id, { ...row, sub_categories: [] }]));
  const roots = [];
  for (const node of nodes.values()) {
    if (node.parent_id == null) roots.push(node);
    else nodes.get(node.parent_id)?.sub_categories.push(node);
  }
  return roots;
}

/** Flat list in display order; `title` is the full path, `name` and `parents` are its parts. */
export function categoryOptions(roots, excludeId) {
  const options = [];
  const stack = roots.map(node => ({ node, parents: [] })).reverse();
  while (stack.length) {
    const { node, parents } = stack.pop();
    if (String(node.id) === String(excludeId)) continue;
    const path = [...parents, node.title];
    options.push({ id: String(node.id), title: path.join(" / "), name: node.title, parents });
    for (let i = node.sub_categories.length - 1; i >= 0; i--) {
      stack.push({ node: node.sub_categories[i], parents: path });
    }
  }
  return options;
}

export const getSubCategories = (category) =>
  Array.isArray(category?.sub_categories) ? category.sub_categories : [];

/** Path from the root to the category with this id, or [] when it is not in the tree. */
export const findCategoryPath = (categories, id) => {
  if (id === null || id === undefined || id === "") return [];
  for (const category of categories) {
    if (String(category.id) === String(id)) return [category];
    const below = findCategoryPath(getSubCategories(category), id);
    if (below.length > 0) return [category, ...below];
  }
  return [];
};
