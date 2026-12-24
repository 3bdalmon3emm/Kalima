-- Booklet covers and design products, the "paid" step, refunds and the design
-- status of an order. Additive and idempotent.

ALTER TABLE "required_field_definitions" ADD COLUMN IF NOT EXISTS "is_design" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "is_design_product" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "general_settings" ADD COLUMN IF NOT EXISTS "cover_change_fee" DECIMAL(10,2) NOT NULL DEFAULT 0;

-- cover_mode: NULL (no cover change), 'own' (the customer's image, with the
-- fee) or 'order_design' (a design bought in the same order, no fee).
ALTER TABLE "carts" ADD COLUMN IF NOT EXISTS "cover_fees" DECIMAL(10,2) NOT NULL DEFAULT 0;
ALTER TABLE "cart_items" ADD COLUMN IF NOT EXISTS "cover_mode" VARCHAR(20);
ALTER TABLE "cart_items" ADD COLUMN IF NOT EXISTS "design_item_id" INTEGER;
ALTER TABLE "cart_items" ADD COLUMN IF NOT EXISTS "cover_fee" DECIMAL(10,2) NOT NULL DEFAULT 0;

ALTER TABLE "purchase_items" ADD COLUMN IF NOT EXISTS "cover_mode" VARCHAR(20);
ALTER TABLE "purchase_items" ADD COLUMN IF NOT EXISTS "design_item_id" INTEGER;
ALTER TABLE "purchase_items" ADD COLUMN IF NOT EXISTS "design_number" INTEGER;
ALTER TABLE "purchase_items" ADD COLUMN IF NOT EXISTS "cover_fee" DECIMAL(10,2) NOT NULL DEFAULT 0;
ALTER TABLE "purchase_items" ADD COLUMN IF NOT EXISTS "is_design" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "purchase_items" ADD COLUMN IF NOT EXISTS "final_design_key" TEXT;
ALTER TABLE "purchase_items" ADD COLUMN IF NOT EXISTS "final_design_name" VARCHAR(255);
ALTER TABLE "purchase_items" ADD COLUMN IF NOT EXISTS "final_design_mime" VARCHAR(150);
ALTER TABLE "purchase_items" ADD COLUMN IF NOT EXISTS "final_design_by" INTEGER;
ALTER TABLE "purchase_items" ADD COLUMN IF NOT EXISTS "final_design_at" TIMESTAMP(6);

ALTER TABLE "purchases" ADD COLUMN IF NOT EXISTS "cover_fees" DECIMAL(10,2) NOT NULL DEFAULT 0;
ALTER TABLE "purchases" ADD COLUMN IF NOT EXISTS "paid_at" TIMESTAMP(6);
ALTER TABLE "purchases" ADD COLUMN IF NOT EXISTS "paid_by" INTEGER;
ALTER TABLE "purchases" ADD COLUMN IF NOT EXISTS "paid_amount" DECIMAL(10,2);
-- design_status: NULL (no designs in the order), 'pending' or 'done'.
ALTER TABLE "purchases" ADD COLUMN IF NOT EXISTS "design_status" VARCHAR(20);

CREATE INDEX IF NOT EXISTS "ix_purchases_paid_at" ON "purchases"("paid_at");
CREATE INDEX IF NOT EXISTS "ix_purchases_design_status" ON "purchases"("design_status");

-- What was given back to the customer after paying. A negative amount is extra
-- money collected when a change made the order dearer.
CREATE TABLE IF NOT EXISTS "purchase_refunds" (
  "id" SERIAL PRIMARY KEY,
  "purchase_id" INTEGER NOT NULL,
  "amount" DECIMAL(10,2) NOT NULL,
  "suggested_amount" DECIMAL(10,2) NOT NULL,
  "reason" TEXT NOT NULL,
  "changes" JSONB,
  "created_by" INTEGER,
  "created_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "ix_purchase_refunds_purchase" ON "purchase_refunds"("purchase_id");
DO $$
BEGIN
  ALTER TABLE "purchase_refunds" ADD CONSTRAINT "purchase_refunds_purchase_id_fkey" FOREIGN KEY ("purchase_id") REFERENCES "purchases"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- Orders already past the new step were paid for before it existed.
UPDATE "purchases"
SET "paid_at" = COALESCE("received_at", "confirmed_at", "delivered_at", "created_at"),
    "paid_by" = COALESCE("received_by", "confirmed_by"),
    "paid_amount" = "total"
WHERE "paid_at" IS NULL AND "status" IN ('received', 'confirmed', 'delivered', 'returned');
