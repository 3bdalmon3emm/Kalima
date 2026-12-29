import type { PrismaClient } from "../../../libs/db/prisma";
import { prisma } from "../../../libs/db/prisma";
import { CreateCategoryDto, UpdateCategoryDto } from "../dtos/category.dto";
import { categories } from "../generated/prisma/client";
import { BadRequestError, NotFoundError } from "../../../libs/errors";

// ============================================
// CONSTANTS
// ============================================

const SUB_CATEGORIES_SELECT = {
  id: true,
  title: true,
  active: true,
};

const CATEGORY_SELECT = {
  id: true,
  title: true,
  active: true,
  description: true,
  parent: { select: { id: true, title: true } },
  product_categories: {
    select: { product_id: true },
  },
  sub_categories: {
    select: {
      ...SUB_CATEGORIES_SELECT,
      sub_categories: { select: SUB_CATEGORIES_SELECT },
    },
  },
  created_at: true,
  updated_at: true,
};

interface CATEGORY_RETURN {
  id: number;
  title: string;
  active: boolean;
  description: string;
  parent: { id: number; title: string } | null;
  product_categories: { product_id: number }[];
  sub_categories: {
    id: number;
    title: string;
    active: boolean;
    sub_categories: {}[];
  }[];
  created_at: Date;
  updated_at: Date;
}

// ============================================
// CATEGORY SERVICE
// ============================================

class CategoryService {
  constructor(private db: PrismaClient = prisma) {}

  // ============================================
  // CREATE
  // ============================================

  async createCategory(dto: CreateCategoryDto): Promise<categories> {
    // If parent_id is provided, validate it exists
    if (dto.parent_id) {
      const parent = await this.db.categories.findUnique({
        where: { id: dto.parent_id },
      });
      if (!parent) {
        throw new NotFoundError("Parent category not found");
      }
    }

    const category = await this.db.categories.create({
      data: {
        title: dto.title,
        description: dto.description,
        parent_id: dto.parent_id ?? null,
      },
    });

    return category;
  }

  // ============================================
  // READ — ALL (with tree structure)
  // ============================================

  // Flat rows avoid a fixed join depth and keep the response linear in size.
  async getHierarchy(activeOnly: boolean) {
    return this.db.categories.findMany({
      where: activeOnly ? { active: true } : {},
      select: { id: true, title: true, parent_id: true },
      orderBy: [{ created_at: "desc" }, { id: "desc" }],
    });
  }

  /**
   * Returns a page of categories with a two-generation preview.
   * If active filter is provided, only returns matching categories.
   */
  async getAllCategories(filters?: {
    active?: boolean;
    page?: number;
    limit?: number;
  }): Promise<{
    data: CATEGORY_RETURN[];
    total: number;
    page: number;
    limit: number;
  }> {
    const page = filters?.page ?? 1;
    const limit = filters?.limit ?? 50;
    const skip = (page - 1) * limit;

    const where: any = {};

    if (filters?.active !== undefined) {
      where.active = filters.active;
    }

    const [data, total] = await Promise.all([
      this.db.categories.findMany({
        where,
        select: CATEGORY_SELECT,
        orderBy: { created_at: "desc" },
        skip,
        take: limit,
      }),
      this.db.categories.count({ where }),
    ]);

    return { data, total, page, limit };
  }

  // ============================================
  // EXTRA READS — ROOTS & CHILDREN (public, no auth)
  // ============================================

  /**
   * Return only root (parent) categories (parent_id = null).
   * Optional `active` filter supported.
   */
  async getRootCategories(filters?: {
    active?: boolean;
    page?: number;
    limit?: number;
  }): Promise<{
    data: CATEGORY_RETURN[];
    total: number;
    page: number;
    limit: number;
  }> {
    const page = filters?.page ?? 1;
    const limit = filters?.limit ?? 10;
    const skip = (page - 1) * limit;

    const where: any = { parent_id: null };
    if (filters?.active !== undefined) where.active = filters.active;

    const [data, total] = await Promise.all([
      this.db.categories.findMany({
        where,
        select: CATEGORY_SELECT,
        orderBy: { created_at: "desc" },
        skip,
        take: limit,
      }),
      this.db.categories.count({ where }),
    ]);

    return { data, total, page, limit };
  }

  /**
   * Return direct children of a parent category (parent_id = parentId).
   * Throws NotFoundError when parent does not exist.
   */
  async getChildrenByParent(
    parentId: number,
    filters?: { active?: boolean; page?: number; limit?: number },
  ): Promise<{
    data: CATEGORY_RETURN[];
    total: number;
    page: number;
    limit: number;
  }> {
    const page = filters?.page ?? 1;
    const limit = filters?.limit ?? 10;
    const skip = (page - 1) * limit;

    const parent = await this.db.categories.findUnique({
      where: { id: parentId },
      select: { id: true },
    });
    if (!parent) throw new NotFoundError("Parent category not found");

    const where: any = { parent_id: parentId };
    if (filters?.active !== undefined) where.active = filters.active;

    const [data, total] = await Promise.all([
      this.db.categories.findMany({
        where,
        orderBy: { created_at: "desc" },
        select: CATEGORY_SELECT,
        skip,
        take: limit,
      }),
      this.db.categories.count({ where }),
    ]);

    return { data, total, page, limit };
  }

  // ============================================
  // READ — SINGLE
  // ============================================

  async getCategoryById(id: number): Promise<CATEGORY_RETURN> {
    const category = await this.db.categories.findUnique({
      where: { id },
      select: CATEGORY_SELECT,
    });

    if (!category) {
      throw new NotFoundError("Category not found");
    }

    return category;
  }

  // ============================================
  // UPDATE
  // ============================================

  async updateCategory(
    id: number,
    dto: UpdateCategoryDto,
  ): Promise<categories> {
    const category = await this.db.categories.findUnique({
      where: { id },
    });
    if (!category) {
      throw new NotFoundError("Category not found");
    }

    // If changing parent, prevent cycles
    if (dto.parent_id !== undefined) {
      if (dto.parent_id === id) {
        throw new BadRequestError("A category cannot be its own parent");
      }

      if (dto.parent_id !== null) {
        const parent = await this.db.categories.findUnique({
          where: { id: dto.parent_id },
        });
        if (!parent) {
          throw new NotFoundError("Parent category not found");
        }

        // Check that new parent is not a descendant of this category
        const isDescendant = await this.isDescendantOf(dto.parent_id, id);
        if (isDescendant) {
          throw new BadRequestError(
            "Cannot move a category under one of its own descendants",
          );
        }
      }
    }

    // If archiving, cascade to children
    if (dto.active === false && category.active !== false) {
      await this.archiveCascade(id);
    }

    const data: any = { updated_at: new Date() };
    if (dto.title !== undefined) data.title = dto.title;
    if (dto.description !== undefined) data.description = dto.description;
    if (dto.parent_id !== undefined) data.parent_id = dto.parent_id;
    if (dto.active !== undefined) data.active = dto.active;

    const updated = await this.db.categories.update({
      where: { id },
      data,
    });

    return updated;
  }

  // ============================================
  // DELETE
  // ============================================

  /**
   * Deletes a category.
   * @param deleteProducts - if true, also deletes all products linked
   *   to this category (and its children). If false, only unlinks them.
   *
   * Children are always deleted (cascade via DB relation).
   */
  async deleteCategory(id: number, deleteProducts: boolean): Promise<void> {
    const category = await this.db.categories.findUnique({
      where: { id },
    });
    if (!category) {
      throw new NotFoundError("Category not found");
    }

    // Collect all descendant category IDs (including self)
    const allCategoryIds = await this.collectDescendantIds(id);

    if (deleteProducts) {
      // Find all product IDs linked to these categories
      const productLinks = await this.db.product_categories.findMany({
        where: { category_id: { in: allCategoryIds } },
        select: { product_id: true },
      });
      const productIds = [...new Set(productLinks.map((p) => p.product_id))];

      if (productIds.length > 0) {
        // Delete products (cascade will clean up product_required_fields, product_categories)
        await this.db.products.deleteMany({
          where: { id: { in: productIds } },
        });
      }
    } else {
      // Just unlink products from these categories
      await this.db.product_categories.deleteMany({
        where: { category_id: { in: allCategoryIds } },
      });
    }

    // Delete the category (children cascade via DB)
    await this.db.categories.delete({
      where: { id },
    });
  }

  // ============================================
  // HELPERS
  // ============================================

  /**
   * Checks if `possibleDescendantId` is a descendant of `ancestorId`.
   */
  private async isDescendantOf(
    possibleDescendantId: number,
    ancestorId: number,
  ): Promise<boolean> {
    let currentId: number | null = possibleDescendantId;

    const visited = new Set<number>();
    while (currentId) {
      if (visited.has(currentId)) throw new BadRequestError("Circular category hierarchy");
      visited.add(currentId);
      const cat = await this.db.categories.findUnique({
        where: { id: currentId },
        select: { parent_id: true },
      });
      if (!cat || !cat.parent_id) return false;
      if (cat.parent_id === ancestorId) return true;
      currentId = cat.parent_id;
    }

    return false;
  }

  /**
   * Collects all descendant IDs (including the given category itself).
   */
  private async collectDescendantIds(categoryId: number): Promise<number[]> {
    const ids: number[] = [categoryId];
    const children = await this.db.categories.findMany({
      where: { parent_id: categoryId },
      select: { id: true },
    });

    for (const child of children) {
      const childIds = await this.collectDescendantIds(child.id);
      ids.push(...childIds);
    }

    return ids;
  }

  /**
   * Recursively archives all children of a category.
   */
  private async archiveCascade(categoryId: number): Promise<void> {
    const children = await this.db.categories.findMany({
      where: { parent_id: categoryId },
      select: { id: true },
    });

    for (const child of children) {
      await this.archiveCascade(child.id);
    }

    await this.db.categories.update({
      where: { id: categoryId },
      data: { active: false, updated_at: new Date() },
    });
  }
}

export const categoryService = new CategoryService();
