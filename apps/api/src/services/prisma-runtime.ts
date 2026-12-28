import { getPrismaClient } from "../config/prisma-client.js";
import type { AppConfig } from "../config/env.js";
import { PrismaAssessmentService } from "./prisma-assessment.service.js";
import { PrismaCertificateService } from "./prisma-certificate.service.js";
import { PrismaCommerceService } from "./prisma-commerce.service.js";
import { PrismaCommunityService } from "./prisma-community.service.js";
import { PrismaCourseService } from "./prisma-course.service.js";
import { PrismaIdentityService } from "./prisma-identity.service.js";
import { PrismaJobsService } from "./prisma-jobs.service.js";
import { PrismaMediaService } from "./prisma-media.service.js";
import { PrismaMarketplaceService } from "./prisma-marketplace.service.js";
import { PrismaOrganizationService } from "./prisma-organization.service.js";
import { PrismaOnboardingService } from "./prisma-onboarding.service.js";
import { PrismaAdminUsersService } from "./prisma-admin-users.service.js";
import { PrismaBatchService } from "./prisma-batch.service.js";
import { PrismaPlacementService } from "./prisma-placement.service.js";
import { getPrivateAssetStorage } from "./private-asset-storage.service.js";
import { PrismaSupportService } from "./prisma-support.service.js";
import { PrismaSubscriptionService } from "./prisma-subscription.service.js";

export function prismaServices(config: AppConfig) {
  const prisma = getPrismaClient(config.databaseUrl);
  const certificates = new PrismaCertificateService(prisma);
  const jobs = new PrismaJobsService(prisma);
  const subscriptions = new PrismaSubscriptionService(prisma);
  const assertMemberEntitlement = (tx: import("@prisma/client").Prisma.TransactionClient, tenantId: string, kind: "STUDENT" | "INSTRUCTOR", excludeUserId?: string) => subscriptions.assertCanAdd(tx, tenantId, kind, excludeUserId);
  const assertCourseEntitlement = (tx: import("@prisma/client").Prisma.TransactionClient, tenantId: string) => subscriptions.assertCanAdd(tx, tenantId, "COURSE");
  const assertStorageEntitlement = (tx: import("@prisma/client").Prisma.TransactionClient, tenantId: string, size: number) => subscriptions.assertStorageAvailable(tx, tenantId, size);
  return {
    prisma,
    identity: new PrismaIdentityService(prisma, config),
    organizations: new PrismaOrganizationService(prisma, assertMemberEntitlement),
    onboarding: new PrismaOnboardingService(prisma),
    adminUsers: new PrismaAdminUsersService(prisma, assertMemberEntitlement),
    batches: new PrismaBatchService(prisma),
    courses: new PrismaCourseService(prisma, (studentId, courseId) => certificates.recalculateCourseCompletion(studentId, courseId), assertCourseEntitlement),
    assessments: new PrismaAssessmentService(prisma, (studentId, courseId) => certificates.recalculateCourseCompletion(studentId, courseId)),
    certificates,
    commerce: new PrismaCommerceService(prisma),
    community: new PrismaCommunityService(prisma),
    jobs,
    placements: new PrismaPlacementService(prisma, jobs),
    media: new PrismaMediaService(prisma, getPrivateAssetStorage(), assertStorageEntitlement),
    marketplace: new PrismaMarketplaceService(prisma),
    support: new PrismaSupportService(prisma),
    subscriptions,
  };
}
