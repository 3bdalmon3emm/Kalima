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

export function categoryOptions(roots, excludeId) {
  const options = [];
  const stack = roots.map(node => ({ node, path: "" })).reverse();
  while (stack.length) {
    const { node, path } = stack.pop();
    if (String(node.id) === String(excludeId)) continue;
    const title = path ? `${path} / ${node.title}` : node.title;
    options.push({ id: String(node.id), title });
    for (let i = node.sub_categories.length - 1; i >= 0; i--) {
      stack.push({ node: node.sub_categories[i], path: title });
    }
  }
  return options;
}
