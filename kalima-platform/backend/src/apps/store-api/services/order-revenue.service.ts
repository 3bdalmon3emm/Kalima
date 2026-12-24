import type { Prisma } from "../generated/prisma/client";
import { prisma } from "../../../libs/db/prisma";

/**
 * Orders that count as money in: paid for, not returned and not deleted. An
 * order's revenue is what was paid minus what was given back; its total is not
 * used, because a cancelled item lowers the total even when nothing is refunded.
 */
export const REVENUE_WHERE = {
  paid_at: { not: null },
  status: { not: "returned" },
  deleted_at: null,
  is_deleted: { not: true },
} satisfies Prisma.purchasesWhereInput;

export async function orderRevenue(where: Prisma.purchasesWhereInput = {}) {
  const scope: Prisma.purchasesWhereInput = { AND: [REVENUE_WHERE, where] };
  const [paid, refunds] = await Promise.all([
    prisma.purchases.aggregate({ where: scope, _sum: { paid_amount: true }, _count: { id: true } }),
    prisma.purchase_refunds.aggregate({ where: { purchases: scope }, _sum: { amount: true } }),
  ]);
  const refunded = Number(refunds._sum.amount || 0);
  return {
    orders: paid._count.id,
    refunded,
    revenue: Number(paid._sum.paid_amount || 0) - refunded,
  };
}

/** One order's net money, for lists that already loaded it. */
export function netPaid(order: {
  paid_amount?: Prisma.Decimal | number | null;
  purchase_refunds?: Array<{ amount: Prisma.Decimal | number }>;
}): number {
  const refunded = (order.purchase_refunds ?? []).reduce((sum, r) => sum + Number(r.amount), 0);
  return Number(order.paid_amount || 0) - refunded;
}
