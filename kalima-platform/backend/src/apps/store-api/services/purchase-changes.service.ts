import crypto from "crypto";
import path from "path";
import { promises as fsp } from "fs";
import type { Request, Response } from "express";
import type { Server as SocketIOServer } from "socket.io";
import type { Prisma } from "../generated/prisma/client";
import { prisma } from "../../../libs/db/prisma";
import { BadRequestError, NotFoundError } from "../../../libs/errors";
import { isR2Enabled, putObject, proxyObject, deleteObject } from "../../../libs/storage";
import { resolveUploadPath } from "../../../libs/uploadsRoot";
import { buildContentDisposition, normalizeOriginalFilename } from "../utils/filename";
import { designStatusOf } from "../utils/orderDesigns";
import { getEmailService } from "../emails/email.service";
import { imageService } from "./image.service";
import { generalSettingsService } from "./general-settings.service";
import { netPaid } from "./order-revenue.service";
import {
  notificationService,
  notification_key_enum,
  NOTIFICATION_CATEGORY,
} from "./notification.service";

export type CoverChange = {
  item_id: number;
  /** none: original cover · own: the customer's image · order_design: a design of this order. */
  mode: "none" | "own" | "order_design";
  design_item_id?: number | null;
};

export type OrderChanges = {
  remove_item_ids: number[];
  covers: CoverChange[];
  /** Money given back; negative when the customer paid the difference. */
  refund_amount?: number;
  reason?: string;
};

type Tx = Prisma.TransactionClient;

const CLEARED_DESIGN = {
  final_design_key: null,
  final_design_name: null,
  final_design_mime: null,
  final_design_by: null,
  final_design_at: null,
};

const money = (n: number) => Math.round(n * 100) / 100;

class PurchaseChangesService {
  private async load(db: Tx | typeof prisma, purchaseId: number) {
    const purchase = await db.purchases.findUnique({
      where: { id: purchaseId },
      include: {
        users: { select: { id: true, name: true, email: true } },
        purchase_refunds: { select: { amount: true } },
        purchase_items: {
          orderBy: { id: "asc" },
          include: {
            purchase_item_required_fields: {
              include: { required_field_definitions: { select: { is_design: true, field_type: true } } },
            },
            products: {
              select: {
                title: true,
                product_required_fields: {
                  where: {
                    active: true,
                    required_field_definitions: { is_design: true, field_type: "image" },
                  },
                  select: { field_definition_id: true },
                },
              },
            },
          },
        },
      },
    });
    if (!purchase || purchase.deleted_at || purchase.is_deleted) throw new NotFoundError("Purchase not found");
    if (purchase.status === "returned") throw new BadRequestError("A returned order cannot be changed");
    return purchase;
  }

  /** Works out the order after the changes, without saving anything. */
  private async plan(db: Tx | typeof prisma, purchaseId: number, changes: OrderChanges) {
    const purchase = await this.load(db, purchaseId);
    const feeNow = Number((await generalSettingsService.getSettings()).cover_change_fee || 0);
    const active = purchase.purchase_items.filter((i) => !i.is_deleted);
    const byId = new Map(active.map((i) => [i.id, i]));
    const labelOf = (i: (typeof active)[number]) => i.products?.title ?? "Product";

    const removeIds = new Set(changes.remove_item_ids);
    for (const id of removeIds) if (!byId.has(id)) throw new NotFoundError("Item not found in this purchase");
    const remaining = active.filter((i) => !removeIds.has(i.id));
    if (remaining.length === 0) {
      throw new BadRequestError("Cannot remove the last item. Delete the entire purchase instead.");
    }
    if (removeIds.size === 0 && changes.covers.length === 0) throw new BadRequestError("Nothing to change");

    const coverOf = new Map(changes.covers.map((c) => [c.item_id, c]));
    const remainingIds = new Set(remaining.map((i) => i.id));
    const covers: Array<{
      item: (typeof active)[number];
      mode: "own" | "order_design" | null;
      design_item_id: number | null;
      fee: number;
      field_id: number | null;
    }> = [];
    for (const change of coverOf.values()) {
      const item = byId.get(change.item_id);
      if (!item) throw new NotFoundError("Item not found in this purchase");
      if (removeIds.has(item.id)) continue;
      if (item.is_design) throw new BadRequestError("A design has no cover to change");
      const oldField = item.purchase_item_required_fields.find(
        (f) => f.required_field_definitions?.is_design && f.required_field_definitions.field_type === "image",
      );
      const field_id = item.products?.product_required_fields[0]?.field_definition_id ?? oldField?.field_definition_id ?? null;
      if (change.mode === "own") {
        if (!field_id) throw new BadRequestError("This product has no cover to change");
        covers.push({
          item,
          mode: "own",
          design_item_id: null,
          // Replacing the image is not a new cover change.
          fee: item.cover_mode === "own" ? Number(item.cover_fee) : feeNow * item.quantity,
          field_id,
        });
      } else if (change.mode === "order_design") {
        const design = change.design_item_id ? byId.get(change.design_item_id) : undefined;
        if (!design?.is_design || !remainingIds.has(design.id)) {
          throw new BadRequestError("This design is not in the order");
        }
        covers.push({ item, mode: "order_design", design_item_id: design.id, fee: 0, field_id });
      } else {
        covers.push({ item, mode: null, design_item_id: null, fee: 0, field_id });
      }
    }

    // A booklet cannot be left pointing at a design that is gone.
    const orphans = remaining.filter(
      (i) =>
        i.cover_mode === "order_design" &&
        i.design_item_id !== null &&
        removeIds.has(i.design_item_id) &&
        !coverOf.has(i.id),
    );
    if (orphans.length > 0) {
      throw new BadRequestError(`Choose a cover for the booklets that used this design: ${orphans.map(labelOf).join(", ")}`);
    }

    const feeOf = new Map(covers.map((c) => [c.item.id, c.fee]));
    const removed = active.filter((i) => removeIds.has(i.id));
    const subtotal = money(remaining.reduce((s, i) => s + Number(i.price_at_purchase) * i.quantity, 0));
    // A removed item takes its own coupon discount with it.
    const discount = money(
      Math.max(0, Number(purchase.discount) - removed.reduce((s, i) => s + Number(i.discount || 0), 0)),
    );
    const cover_fees = money(remaining.reduce((s, i) => s + (feeOf.get(i.id) ?? Number(i.cover_fee || 0)), 0));
    const total = money(Math.max(0, subtotal - discount) + cover_fees);
    const oldTotal = Number(purchase.total);
    const isPaid = purchase.paid_at !== null;
    const net = money(netPaid(purchase));
    const difference = money(oldTotal - total);

    return {
      purchase,
      removed,
      covers,
      totals: { subtotal, discount, cover_fees, total },
      summary: {
        old_total: oldTotal,
        new_total: total,
        difference,
        is_paid: isPaid,
        net_paid: isPaid ? net : 0,
        suggested_refund: isPaid ? Math.min(difference, net) : 0,
      },
    };
  }

  /** What the changes would do to the money, before anyone confirms. */
  async preview(purchaseId: number, changes: OrderChanges) {
    return (await this.plan(prisma, purchaseId, changes)).summary;
  }

  /** Applies cancellations and cover changes to an order, with the refund. */
  async apply(
    purchaseId: number,
    changes: OrderChanges,
    files: Map<number, Express.Multer.File>,
    adminId: number | undefined,
    io?: SocketIOServer | null,
  ) {
    // Validate before storing any upload.
    const first = await this.plan(prisma, purchaseId, changes);
    for (const cover of first.covers) {
      if (cover.mode === "own" && cover.item.cover_mode !== "own" && !files.has(cover.item.id)) {
        throw new BadRequestError("Upload the customer's cover image");
      }
    }
    this.checkRefund(first.summary, changes);
    const images = new Map<number, string>();
    for (const cover of first.covers) {
      const file = cover.mode === "own" ? files.get(cover.item.id) : undefined;
      if (file) images.set(cover.item.id, (await imageService.uploadImage(file)).url);
    }

    const { plan, refund } = await prisma.$transaction(async (tx) => {
      // Two staff members changing one order take turns.
      await tx.$queryRaw`SELECT id FROM kalima.purchases WHERE id = ${purchaseId} FOR UPDATE`;
      const plan = await this.plan(tx, purchaseId, changes);
      const refund = this.checkRefund(plan.summary, changes);
      const now = new Date();

      if (plan.removed.length > 0) {
        await tx.purchase_items.updateMany({
          where: { id: { in: plan.removed.map((i) => i.id) } },
          data: { deleted_at: now, is_deleted: true },
        });
      }
      for (const { item, mode, design_item_id, fee, field_id } of plan.covers) {
        const url = images.get(item.id);
        const keepsImage = mode === "own" && !url;
        if (!keepsImage) {
          await tx.purchase_item_required_fields.deleteMany({
            where: {
              purchase_item_id: item.id,
              required_field_definitions: { is_design: true, field_type: "image" },
            },
          });
          if (url && field_id) {
            await tx.purchase_item_required_fields.create({
              data: { purchase_item_id: item.id, field_definition_id: field_id, value: url },
            });
          }
        }
        await tx.purchase_items.update({
          where: { id: item.id },
          data: {
            cover_mode: mode,
            design_item_id,
            cover_fee: fee,
            updated_at: now,
            // A finished design for the old cover no longer fits.
            ...(keepsImage ? {} : CLEARED_DESIGN),
          },
        });
      }

      if (plan.summary.is_paid) {
        await tx.purchase_refunds.create({
          data: {
            purchase_id: purchaseId,
            amount: refund,
            suggested_amount: plan.summary.suggested_refund,
            reason: (changes.reason ?? "").trim().slice(0, 1000),
            created_by: adminId ?? null,
            changes: [
              ...plan.removed.map((i) => ({ type: "removed", title: i.products?.title ?? "", number: i.design_number })),
              ...plan.covers.map((c) => ({ type: `cover_${c.mode ?? "none"}`, title: c.item.products?.title ?? "" })),
            ],
          },
        });
      }
      if (plan.summary.difference !== 0) {
        await tx.user_analytics.updateMany({
          where: { user_id: plan.purchase.user_id },
          data: { total_spent: { decrement: plan.summary.difference } },
        });
      }
      const items = await tx.purchase_items.findMany({ where: { purchase_id: purchaseId } });
      await tx.purchases.update({
        where: { id: purchaseId },
        data: { ...plan.totals, design_status: designStatusOf(items), has_admin_edits: true, updated_at: now },
      });
      return { plan, refund };
    });

    this.tellCustomer(plan, adminId, io);
    return { ...plan.summary, refund_amount: refund };
  }

  /** The refund to record: the staff's amount inside its limits, with a reason. */
  private checkRefund(
    summary: { is_paid: boolean; difference: number; suggested_refund: number; net_paid: number },
    changes: OrderChanges,
  ): number {
    if (!summary.is_paid) return 0;
    if ((changes.reason ?? "").trim().length < 3) throw new BadRequestError("Write the reason for this change");
    const amount = money(changes.refund_amount ?? summary.suggested_refund);
    const min = Math.min(0, summary.difference);
    const max = summary.difference > 0 ? summary.net_paid : 0;
    if (!Number.isFinite(amount) || amount < min || amount > max) {
      throw new BadRequestError(`The refund must be between ${min} and ${max}`);
    }
    return amount;
  }

  private tellCustomer(
    plan: Awaited<ReturnType<PurchaseChangesService["plan"]>>,
    adminId?: number,
    io?: SocketIOServer | null,
  ) {
    if (plan.removed.length === 0) return;
    const { purchase } = plan;
    notificationService
      .sendToUser(io ?? null, purchase.users.id, NOTIFICATION_CATEGORY.ORDER_ITEM_DELETED,
        notification_key_enum.ORDER_ITEM_DELETED,
        { entityType: "purchase", entityId: purchase.id, createdBy: adminId })
      .catch((err) => console.error("[Purchases] Failed to send item delete notification:", err));
    if (!purchase.users.email) return;
    getEmailService()
      .sendOrderItemDeletedEmail(purchase.users.email, {
        name: purchase.users.name,
        purchaseSerial: purchase.purchase_serial ?? "N/A",
        itemName: plan.removed.map((i) => i.products?.title ?? "Product").join(", "),
      })
      .catch((err) => console.error("[Purchases] Failed to send item delete email:", err));
  }

  // =============================================================
  // Finished designs
  // =============================================================

  private async designItem(purchaseId: number, itemId: number) {
    const item = await prisma.purchase_items.findFirst({
      where: { id: itemId, purchase_id: purchaseId, is_deleted: { not: true }, purchases: { deleted_at: null } },
      include: { purchases: { select: { user_id: true } } },
    });
    if (!item) throw new NotFoundError("Item not found in this purchase");
    return item;
  }

  private async saveDesign(purchaseId: number, itemId: number, data: Prisma.purchase_itemsUpdateInput) {
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM kalima.purchases WHERE id = ${purchaseId} FOR UPDATE`;
      await tx.purchase_items.update({ where: { id: itemId }, data });
      const items = await tx.purchase_items.findMany({ where: { purchase_id: purchaseId } });
      await tx.purchases.update({ where: { id: purchaseId }, data: { design_status: designStatusOf(items) } });
    });
  }

  async uploadFinalDesign(purchaseId: number, itemId: number, file: Express.Multer.File, adminId: number) {
    const item = await this.designItem(purchaseId, itemId);
    if (!item.is_design && !item.cover_mode) throw new BadRequestError("This item has no design");
    const name = normalizeOriginalFilename(file.originalname, "design");
    const key = `final-designs/${Date.now()}-${crypto.randomBytes(8).toString("hex")}${path.extname(name).toLowerCase()}`;
    if (isR2Enabled()) {
      await putObject({ key, body: file.buffer, contentType: file.mimetype });
    } else {
      await fsp.mkdir(resolveUploadPath("final-designs"), { recursive: true });
      await fsp.writeFile(resolveUploadPath(key), file.buffer);
    }
    await this.saveDesign(purchaseId, itemId, {
      final_design_key: key,
      final_design_name: name.slice(-255),
      final_design_mime: file.mimetype.slice(0, 150),
      final_design_by: adminId,
      final_design_at: new Date(),
    });
    if (item.final_design_key) await this.dropFile(item.final_design_key);
  }

  async removeFinalDesign(purchaseId: number, itemId: number) {
    const item = await this.designItem(purchaseId, itemId);
    if (!item.final_design_key) return;
    await this.saveDesign(purchaseId, itemId, CLEARED_DESIGN);
    await this.dropFile(item.final_design_key);
  }

  /** Staff, or the customer who owns the order. */
  async sendFinalDesign(purchaseId: number, itemId: number, viewer: { id: number; isStaff: boolean }, req: Request, res: Response) {
    const item = await this.designItem(purchaseId, itemId);
    if (!viewer.isStaff && item.purchases.user_id !== viewer.id) throw new NotFoundError("Item not found in this purchase");
    if (!item.final_design_key) throw new NotFoundError("The design has not been uploaded yet");
    const contentDisposition = buildContentDisposition("attachment", item.final_design_name, "design");
    if (isR2Enabled()) {
      await proxyObject(item.final_design_key, req, res, {
        contentType: item.final_design_mime ?? undefined,
        contentDisposition,
        cacheControl: "no-store",
      });
      return;
    }
    res.setHeader("Content-Disposition", contentDisposition);
    res.setHeader("Cache-Control", "no-store");
    if (item.final_design_mime) res.type(item.final_design_mime);
    await new Promise<void>((resolve, reject) =>
      res.sendFile(resolveUploadPath(item.final_design_key!), (err) => (err ? reject(err) : resolve())),
    );
  }

  private async dropFile(key: string) {
    try {
      if (isR2Enabled()) await deleteObject(key);
      else await fsp.unlink(resolveUploadPath(key));
    } catch (err) {
      console.error("[Purchases] Failed to remove an old design file:", err);
    }
  }
}

export const purchaseChangesService = new PurchaseChangesService();
