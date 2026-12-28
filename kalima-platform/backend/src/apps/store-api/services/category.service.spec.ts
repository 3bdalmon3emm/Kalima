import { categoryService } from "./category.service";

jest.mock("../../../libs/db/prisma", () => ({
  prisma: { categories: {
    findUnique: jest.fn(({ where: { id } }) => ({ id, parent_id: id > 1 ? id - 1 : null })),
    create: jest.fn(({ data }) => data),
    update: jest.fn(({ data }) => data),
  } },
}));

test("create and move past the old depth limit", async () => {
  await expect(categoryService.createCategory({ title: "Deep", parent_id: 1001 }))
    .resolves.toMatchObject({ parent_id: 1001 });
  await expect(categoryService.updateCategory(1003, { parent_id: 1001 }))
    .resolves.toMatchObject({ parent_id: 1001 });
});

test("reject self and deep descendant moves", async () => {
  await expect(categoryService.updateCategory(1, { parent_id: 1 })).rejects.toThrow(/own parent/);
  await expect(categoryService.updateCategory(1, { parent_id: 1001 })).rejects.toThrow(/descendants/);
});
