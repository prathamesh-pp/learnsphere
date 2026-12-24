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
import { getPrivateAssetStorage } from "./private-asset-storage.service.js";

export function prismaServices(config: AppConfig) {
  const prisma = getPrismaClient(config.databaseUrl);
  const certificates = new PrismaCertificateService(prisma);
  return {
    prisma,
    identity: new PrismaIdentityService(prisma, config),
    organizations: new PrismaOrganizationService(prisma),
    onboarding: new PrismaOnboardingService(prisma),
    adminUsers: new PrismaAdminUsersService(prisma),
    courses: new PrismaCourseService(prisma, (studentId, courseId) => certificates.recalculateCourseCompletion(studentId, courseId)),
    assessments: new PrismaAssessmentService(prisma, (studentId, courseId) => certificates.recalculateCourseCompletion(studentId, courseId)),
    certificates,
    commerce: new PrismaCommerceService(prisma),
    community: new PrismaCommunityService(prisma),
    jobs: new PrismaJobsService(prisma),
    media: new PrismaMediaService(prisma, getPrivateAssetStorage()),
    marketplace: new PrismaMarketplaceService(prisma),
  };
}
