CREATE TYPE "CouponRedemptionStatus" AS ENUM ('RESERVED', 'REDEEMED', 'RELEASED');

ALTER TABLE "coupon_redemptions"
ADD COLUMN "status" "CouponRedemptionStatus";

ALTER TABLE "coupon_redemptions"
ALTER COLUMN "redeemedAt" DROP NOT NULL;
