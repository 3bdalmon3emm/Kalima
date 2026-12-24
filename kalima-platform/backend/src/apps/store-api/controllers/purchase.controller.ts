import { dayRange } from "../utils/dayRange";
import { Request, Response, NextFunction } from "express";
import { validate } from "class-validator";
import { plainToInstance } from "class-transformer";
import { purchasesService } from "../services/purchases.service";
import { purchaseChangesService, type CoverChange, type OrderChanges } from "../services/purchase-changes.service";
import { AdminNoteDto, PurchaseFilterDto } from "../dtos/purchase.dto";
import { ValidationError, BadRequestError } from "../../../libs/errors";

// ---------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------
async function validateDto<T extends object>(
  DtoClass: new () => T,
  body: unknown,
): Promise<T> {
  const dto = plainToInstance(DtoClass, body);
  const errors = await validate(dto);
  if (errors.length > 0) {
    const msgs = errors.flatMap((e) => Object.values(e.constraints || {}));
    throw new ValidationError(msgs);
  }
  return dto;
}

function parseIntParam(
  value: string | string[] | undefined,
  name: string,
): number {
  const raw = Array.isArray(value) ? value[0] : value;
  const parsed = Number(raw);
  if (!raw || Number.isNaN(parsed) || parsed <= 0) {
    throw new BadRequestError(`Invalid ${name}`);
  }
  return parsed;
}

/** Changes arrive as JSON, or as a JSON "changes" field beside uploaded covers. */
function parseChanges(body: any): OrderChanges {
  let raw = body;
  if (typeof body?.changes === "string") {
    try {
      raw = JSON.parse(body.changes);
    } catch {
      throw new BadRequestError("Invalid changes");
    }
  }
  const isId = (x: unknown): x is number => Number.isInteger(x) && (x as number) > 0;
  const remove_item_ids = raw?.remove_item_ids ?? [];
  const covers = raw?.covers ?? [];
  if (!Array.isArray(remove_item_ids) || !remove_item_ids.every(isId) || !Array.isArray(covers)) {
    throw new BadRequestError("Invalid changes");
  }
  for (const c of covers as CoverChange[]) {
    if (!isId(c?.item_id) || !["none", "own", "order_design"].includes(c.mode) || (c.mode === "order_design" && !isId(c.design_item_id))) {
      throw new BadRequestError("Invalid changes");
    }
  }
  const refund = raw?.refund_amount;
  if (refund !== undefined && refund !== null && typeof refund !== "number") throw new BadRequestError("Invalid changes");
  return {
    remove_item_ids,
    covers,
    refund_amount: refund ?? undefined,
    reason: typeof raw?.reason === "string" ? raw.reason : "",
  };
}

const STAFF_ROLES = ["Admin", "SubAdmin", "Moderator"];

// ---------------------------------------------------------------
// Controller
// ---------------------------------------------------------------
export const purchaseController = {
  // ---- Admin / SubAdmin ----

  /** GET / — admin paginated list with search & filters */
  async getAll(req: Request, res: Response, next: NextFunction) {
    try {
      const dto = await validateDto(PurchaseFilterDto, req.query);
      const result = await purchasesService.getAll({
        status: dto.status,
        designStatus: dto.designStatus,
        search: dto.search,
        startDate: dto.startDate,
        endDate: dto.endDate,
        minTotal: dto.minTotal,
        maxTotal: dto.maxTotal,
        productId: dto.productId,
        flag: dto.flag,
        page: dto.page || 1,
        limit: dto.limit || 10,
      });
      res.status(200).json({
        success: true,
        results: result.purchases.length,
        pagination: {
          total: result.total,
          page: result.page,
          pages: result.pages,
          limit: result.limit,
        },
        data: { purchases: result.purchases },
      });
    } catch (err) {
      next(err);
    }
  },

  /** GET /:id — single purchase by ID */
  async getById(req: Request, res: Response, next: NextFunction) {
    try {
      const id = parseIntParam(req.params.id, "purchase ID");
      const purchase = await purchasesService.getById(id);
      res.status(200).json({ success: true, data: { purchase } });
    } catch (err) {
      next(err);
    }
  },

  /** GET /confirmed-count — count all confirmed purchases per admin/month */
  async getConfirmedCount(req: Request, res: Response, next: NextFunction) {
    try {
      const page = parseInt(req.query.page as string) || 1;
      const limit = parseInt(req.query.limit as string) || 10;

      const month = req.query.month
        ? parseInt(req.query.month as string)
        : undefined;
      const year = req.query.year
        ? parseInt(req.query.year as string)
        : undefined;

      const result = await purchasesService.getConfirmedStats(
        page,
        limit,
        month,
        year,
        req.query.all === "1" ? "all" : dayRange(req.query as Record<string, unknown>),
      );

      res.status(200).json({
        success: true,
        data: result.stats,
        pagination: {
          total: result.total,
          page: result.page,
          pages: result.pages,
          limit: result.limit,
        },
      });
    } catch (err) {
      next(err);
    }
  },

  /** GET /confirmed-items/:employeeId — detailed product sales confirmed by an employee */
  async getConfirmedEmployeeProducts(req: Request, res: Response, next: NextFunction) {
    try {
      const employeeId = parseInt(req.params.employeeId as string, 10);
      const page = parseInt(req.query.page as string, 10) || 1;
      const limit = parseInt(req.query.limit as string, 10) || 20;

      const month = req.query.month
        ? parseInt(req.query.month as string, 10)
        : undefined;
      const year = req.query.year
        ? parseInt(req.query.year as string, 10)
        : undefined;
      const type = req.query.type as "all" | "normal" | "ebooklet" | undefined;
      const search = req.query.search as string | undefined;

      const result = await purchasesService.getConfirmedEmployeeProducts(
        employeeId,
        {
          page,
          limit,
          month,
          year,
          range: dayRange(req.query as Record<string, unknown>),
          type,
          search,
        },
      );

      res.status(200).json({
        success: true,
        data: result,
      });
    } catch (err) {
      next(err);
    }
  },

  // ---- Teacher ----

  /** GET /my — teacher's own purchases */
  async getMyPurchases(req: Request, res: Response, next: NextFunction) {
    try {
      const userId = (req.user as any).userId;
      const dto = await validateDto(PurchaseFilterDto, req.query);
      const result = await purchasesService.getByUser(userId, {
        status: dto.status,
        page: dto.page,
        limit: dto.limit,
      });
      res.status(200).json({
        success: true,
        results: result.purchases.length,
        pagination: {
          total: result.total,
          page: result.page,
          pages: result.pages,
          limit: result.limit,
        },
        data: { purchases: result.purchases },
      });
    } catch (err) {
      next(err);
    }
  },

  // ---- Status transitions (Admin / SubAdmin) ----

  /** PATCH /:id/pay — pending → paid */
  async markPaid(req: Request, res: Response, next: NextFunction) {
    try {
      const id = parseIntParam(req.params.id, "purchase ID");
      const purchase = await purchasesService.markPaid(id, (req.user as any).userId);
      res.status(200).json({ success: true, message: "Purchase marked as paid", data: { purchase } });
    } catch (err) {
      next(err);
    }
  },

  /** POST /:id/changes/preview — the new total and the suggested refund */
  async previewChanges(req: Request, res: Response, next: NextFunction) {
    try {
      const id = parseIntParam(req.params.id, "purchase ID");
      const summary = await purchaseChangesService.preview(id, parseChanges(req.body));
      res.status(200).json({ success: true, data: summary });
    } catch (err) {
      next(err);
    }
  },

  /** POST /:id/changes — cancel items or covers, with the refund */
  async applyChanges(req: Request, res: Response, next: NextFunction) {
    try {
      const id = parseIntParam(req.params.id, "purchase ID");
      const files = new Map<number, Express.Multer.File>();
      for (const file of (req.files as Express.Multer.File[] | undefined) ?? []) {
        const match = /^cover_(\d+)$/.exec(file.fieldname);
        if (match) files.set(Number(match[1]), file);
      }
      const summary = await purchaseChangesService.apply(
        id, parseChanges(req.body), files, (req.user as any).userId, req.app.get("io"),
      );
      const purchase = await purchasesService.getById(id);
      res.status(200).json({ success: true, message: "Order updated", data: { purchase, summary } });
    } catch (err) {
      next(err);
    }
  },

  /** POST /:id/items/:itemId/final-design */
  async uploadFinalDesign(req: Request, res: Response, next: NextFunction) {
    try {
      const id = parseIntParam(req.params.id, "purchase ID");
      const itemId = parseIntParam(req.params.itemId, "item ID");
      if (!req.file) throw new BadRequestError("Choose the design file");
      await purchaseChangesService.uploadFinalDesign(id, itemId, req.file, (req.user as any).userId);
      res.status(200).json({ success: true, message: "Design uploaded", data: { purchase: await purchasesService.getById(id) } });
    } catch (err) {
      next(err);
    }
  },

  /** DELETE /:id/items/:itemId/final-design */
  async removeFinalDesign(req: Request, res: Response, next: NextFunction) {
    try {
      const id = parseIntParam(req.params.id, "purchase ID");
      const itemId = parseIntParam(req.params.itemId, "item ID");
      await purchaseChangesService.removeFinalDesign(id, itemId);
      res.status(200).json({ success: true, message: "Design removed", data: { purchase: await purchasesService.getById(id) } });
    } catch (err) {
      next(err);
    }
  },

  /** GET /:id/items/:itemId/final-design — staff, or the order's owner */
  async downloadFinalDesign(req: Request, res: Response, next: NextFunction) {
    try {
      const id = parseIntParam(req.params.id, "purchase ID");
      const itemId = parseIntParam(req.params.itemId, "item ID");
      const user = req.user as any;
      const isStaff = ((user.roles ?? []) as any[]).some((r) => STAFF_ROLES.includes(r?.role ?? r));
      await purchaseChangesService.sendFinalDesign(id, itemId, { id: user.userId, isStaff }, req, res);
    } catch (err) {
      next(err);
    }
  },

  /** PATCH /:id/receive — paid → received */
  async receive(req: Request, res: Response, next: NextFunction) {
    try {
      const id = parseIntParam(req.params.id, "purchase ID");
      const adminId = (req.user as any).userId;
      const io = req.app.get("io");
      const purchase = await purchasesService.receive(id, adminId, io);
      res.status(200).json({
        success: true,
        message: "Purchase marked as received",
        data: { purchase },
      });
    } catch (err) {
      next(err);
    }
  },

  /** PATCH /:id/confirm — received|returned → confirmed */
  async confirm(req: Request, res: Response, next: NextFunction) {
    try {
      const id = parseIntParam(req.params.id, "purchase ID");
      const adminId = (req.user as any).userId;
      const io = req.app.get("io");
      const purchase = await purchasesService.confirm(id, adminId, io);
      res.status(200).json({
        success: true,
        message: "Purchase confirmed successfully",
        data: { purchase },
      });
    } catch (err) {
      next(err);
    }
  },

  /** PATCH /:id/deliver — confirmed → delivered */
  async deliver(req: Request, res: Response, next: NextFunction) {
    try {
      const id = parseIntParam(req.params.id, "purchase ID");
      const adminId = (req.user as any).userId;
      const io = req.app.get("io");
      const purchase = await purchasesService.deliver(id, adminId, io);
      res.status(200).json({ success: true, message: "Purchase delivered successfully", data: { purchase } });
    } catch (err) {
      next(err);
    }
  },

  /** PATCH /:id/return — received|confirmed → returned */
  async returnPurchase(req: Request, res: Response, next: NextFunction) {
    try {
      const id = parseIntParam(req.params.id, "purchase ID");
      const adminId = (req.user as any).userId;
      const io = req.app.get("io");
      const purchase = await purchasesService.returnPurchase(id, adminId, io);
      res.status(200).json({
        success: true,
        message: "Purchase returned successfully",
        data: { purchase },
      });
    } catch (err) {
      next(err);
    }
  },

  // ---- Admin operations ----

  /** PATCH /:id/admin-note — set admin notes */
  async addAdminNote(req: Request, res: Response, next: NextFunction) {
    try {
      const id = parseIntParam(req.params.id, "purchase ID");
      const dto = await validateDto(AdminNoteDto, req.body);
      const adminId = (req.user as any).userId;
      const io = req.app.get("io");

      // Only Admin and SubAdmin trigger customer notifications for notes
      const callerRoles: string[] = ((req.user as any).roles ?? []).map(
        (r: any) => r.role,
      );
      const triggerNotification =
        callerRoles.includes("Admin") || callerRoles.includes("SubAdmin");

      const purchase = await purchasesService.addAdminNote(
        id,
        dto.admin_notes || dto.adminNote || "",
        adminId,
        io,
        triggerNotification,
      );
      res.status(200).json({
        success: true,
        data: { purchase },
      });
    } catch (err) {
      next(err);
    }
  },

  /** DELETE /:id — hard delete */
  async deletePurchase(req: Request, res: Response, next: NextFunction) {
    try {
      const id = parseIntParam(req.params.id, "purchase ID");
      const adminId = (req.user as any).userId;
      const io = req.app.get("io");
      await purchasesService.deletePurchase(id, adminId, io, typeof req.body?.reason === "string" ? req.body.reason : "");
      res.status(200).json({
        success: true,
        message: "Purchase deleted successfully",
      });
    } catch (err) {
      next(err);
    }
  },

  /** GET /deleted — deleted orders (Admin only) */
  async listDeleted(req: Request, res: Response, next: NextFunction) {
    try {
      const page = Math.max(parseInt(req.query.page as string, 10) || 1, 1);
      const limit = Math.min(Math.max(parseInt(req.query.limit as string, 10) || 20, 1), 100);
      const search = typeof req.query.search === "string" ? req.query.search : undefined;
      const result = await purchasesService.listDeleted({ search, page, limit });
      res.status(200).json({ success: true, data: result.orders, pagination: { total: result.total, page: result.page, pages: result.pages, limit: result.limit } });
    } catch (err) {
      next(err);
    }
  },

  /** DELETE /:id/items/:itemId — remove single item */
  async deleteItem(req: Request, res: Response, next: NextFunction) {
    try {
      const purchaseId = parseIntParam(req.params.id, "purchase ID");
      const itemId = parseIntParam(req.params.itemId, "item ID");
      const adminId = (req.user as any).userId;
      const io = req.app.get("io");
      const body = parseChanges({ ...req.body, remove_item_ids: [itemId], covers: [] });
      await purchaseChangesService.apply(purchaseId, body, new Map(), adminId, io);
      const purchase = await purchasesService.getById(purchaseId);
      res.status(200).json({
        success: true,
        message: "Item removed from purchase",
        data: { purchase },
      });
    } catch (err) {
      next(err);
    }
  },
};
