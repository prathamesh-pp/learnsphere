ALTER TABLE "order_items"
ADD COLUMN "position" INTEGER;

CREATE UNIQUE INDEX "order_items_orderId_position_key"
ON "order_items"("orderId", "position");
