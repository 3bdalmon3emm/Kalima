import test from "node:test";
import assert from "node:assert/strict";
import { buildCategoryTree, categoryOptions } from "../src/lib/categoryTree.js";

test("deep parents work independently of row order, excluding the entire edited branch", () => {
  const rows = Array.from({ length: 1002 }, (_, i) => ({
    id: i + 1, parent_id: i || null, title: String(i + 1),
  }));
  const tree = buildCategoryTree(rows.reverse());
  assert.equal(categoryOptions(tree).at(-1).id, "1002");
  assert.deepEqual(categoryOptions(tree, "4").map(option => option.title),
    ["1", "1 / 2", "1 / 2 / 3"]);
});

test("a hidden parent never promotes descendants to the storefront root", () => {
  const tree = buildCategoryTree([
    { id: 4, parent_id: 3 }, { id: 1, parent_id: null }, { id: 3, parent_id: 2 },
  ]);
  assert.deepEqual(tree.map(node => node.id), [1]);
  assert.deepEqual(tree[0].sub_categories, []);
});
