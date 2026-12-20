import type { PrismaClient } from "@prisma/client";
import { Prisma } from "@prisma/client";
import type { z } from "zod";
import { marketplaceQuerySchema } from "../validators/course.validators.js";

export class PrismaMarketplaceError extends Error {
  constructor(readonly status: 404, readonly code: string) { super(code); this.name = "PrismaMarketplaceError"; }
}
type Filters = z.infer<typeof marketplaceQuerySchema>;

export class PrismaMarketplaceService {
  constructor(private readonly prisma: PrismaClient) {}

  private async visibleOrganizations() {
    const organizations = await this.prisma.organization.findMany({ where: { status: "active" }, select: { id: true, name: true, settings: true } });
    return organizations.filter((organization) => (organization.settings as Record<string, unknown> | null)?.marketplaceVisible !== false);
  }

  private price(course: { pricingMode: string; pricePaise: bigint; originalPricePaise: bigint | null; offerStartsAt: Date | null; offerEndsAt: Date | null }) {
    if (course.pricingMode !== "PAID") return { mode: "FREE", currentPricePaise: 0, currency: "INR" };
    const now = new Date();
    const scheduled = course.originalPricePaise !== null && course.offerStartsAt !== null && course.offerStartsAt > now;
    const offer = course.originalPricePaise !== null && course.originalPricePaise > course.pricePaise && (!course.offerStartsAt || course.offerStartsAt <= now) && (!course.offerEndsAt || course.offerEndsAt > now);
    return { mode: "PAID", pricePaise: Number(course.pricePaise), originalPricePaise: course.originalPricePaise === null ? null : Number(course.originalPricePaise), currentPricePaise: Number(scheduled ? course.originalPricePaise : course.pricePaise), onOffer: offer, currency: "INR" };
  }

  private safe(course: any, organizationName: string, instructorName?: string) {
    return {
      id: course.id, title: course.title, slug: course.slug, shortDescription: course.shortDescription, description: course.description,
      learningObjectives: course.learningObjectives, prerequisites: course.prerequisites, category: course.category, subcategory: course.subcategory,
      difficulty: course.difficulty, language: course.language, thumbnailReference: course.thumbnailReference,
      estimatedDurationMinutes: course.estimatedDurationMinutes, tags: course.tags, publishedAt: course.publishedAt,
      organizationName, instructor: { displayName: instructorName ?? "LearnSphere Instructor" }, pricing: this.price(course),
      refundPolicy: { windowDays: course.refundWindowDays, description: course.refundWindowDays ? `Refund requests are accepted within ${course.refundWindowDays} days of payment; approval is subject to review.` : "This course has no self-service refund window." },
    };
  }

  async list(filters: Filters) {
    const organizations = await this.visibleOrganizations(); const tenantIds = organizations.map((o) => o.id);
    if (!tenantIds.length) return { items: [], page: filters.page, limit: filters.limit, total: 0, pages: 0 };
    let instructorIds: string[] | undefined;
    if (filters.instructorId) {
      if (!/^[a-f\d]{24}$/i.test(filters.instructorId)) throw new PrismaMarketplaceError(404, "NOT_FOUND");
      instructorIds = [filters.instructorId];
    } else if (filters.instructor) {
      const people = await this.prisma.user.findMany({ where: { status: "active", displayName: { contains: filters.instructor, mode: "insensitive" } }, select: { id: true }, take: 100 });
      instructorIds = people.map((p) => p.id);
    }
    const where: Prisma.CourseWhereInput = {
      tenantId: { in: tenantIds }, ownerScope: "organization", status: "published", pricingAvailable: true,
      ...(filters.category ? { category: filters.category } : {}), ...(filters.subcategory ? { subcategory: filters.subcategory } : {}),
      ...(filters.difficulty ? { difficulty: filters.difficulty as never } : {}), ...(filters.language ? { language: filters.language } : {}),
      ...(instructorIds ? { ownerId: { in: instructorIds } } : {}),
      ...(filters.q ? { OR: [
        { title: { contains: filters.q, mode: "insensitive" } },
        { shortDescription: { contains: filters.q, mode: "insensitive" } },
        { description: { contains: filters.q, mode: "insensitive" } },
        { category: { contains: filters.q, mode: "insensitive" } },
        { tags: { has: filters.q } },
      ] } : {}),
    };
    const courses = await this.prisma.course.findMany({ where, orderBy: [{ publishedAt: "desc" }, { id: "desc" }] });
    const now = new Date();
    const eligible = courses.map((course) => {
      const pricing = this.price(course); const effectivePrice = pricing.currentPricePaise;
      const titleRank = filters.q ? (course.title.toLowerCase() === filters.q.toLowerCase() ? 4 : course.title.toLowerCase().includes(filters.q.toLowerCase()) ? 3 : course.shortDescription.toLowerCase().includes(filters.q.toLowerCase()) ? 2 : 1) : 0;
      return { course, effectivePrice, titleRank, now };
    }).filter(({ effectivePrice }) => (filters.minPricePaise === undefined || effectivePrice >= filters.minPricePaise) && (filters.maxPricePaise === undefined || effectivePrice <= filters.maxPricePaise));
    if (filters.sort === "price_asc") eligible.sort((a, b) => a.effectivePrice - b.effectivePrice || a.course.id.localeCompare(b.course.id));
    else if (filters.sort === "price_desc") eligible.sort((a, b) => b.effectivePrice - a.effectivePrice || b.course.id.localeCompare(a.course.id));
    else if (filters.sort === "relevance" && filters.q) eligible.sort((a, b) => b.titleRank - a.titleRank || (b.course.publishedAt?.getTime() ?? 0) - (a.course.publishedAt?.getTime() ?? 0) || b.course.id.localeCompare(a.course.id));
    const total = eligible.length; const start = (filters.page - 1) * filters.limit; const pageRows = eligible.slice(start, start + filters.limit);
    const [users] = await Promise.all([this.prisma.user.findMany({ where: { id: { in: pageRows.map(({ course }) => course.ownerId) }, status: "active" }, select: { id: true, displayName: true } })]);
    const orgById = new Map(organizations.map((o) => [o.id, o.name])); const userById = new Map(users.map((u) => [u.id, u.displayName]));
    return { items: pageRows.map(({ course }) => this.safe(course, orgById.get(course.tenantId!) ?? "LearnSphere", userById.get(course.ownerId))), page: filters.page, limit: filters.limit, total, pages: Math.ceil(total / filters.limit) };
  }

  async detail(courseId: string, actorId?: string) {
    if (!/^[a-f\d]{24}$/i.test(courseId)) throw new PrismaMarketplaceError(404, "NOT_FOUND");
    const organizations = await this.visibleOrganizations(); const org = organizations.find((o) => o.id === (""));
    const course = await this.prisma.course.findFirst({ where: { id: courseId, ownerScope: "organization", status: "published", pricingAvailable: true, tenantId: { in: organizations.map((o) => o.id) } }, include: { sections: { where: { status: "published" }, orderBy: { position: "asc" } }, lessons: { where: { status: "published" }, orderBy: { position: "asc" }, select: { id: true, sectionId: true, title: true, description: true, contentType: true, estimatedDurationMinutes: true, position: true } } } });
    if (!course?.tenantId) throw new PrismaMarketplaceError(404, "NOT_FOUND");
    const organization = organizations.find((o) => o.id === course.tenantId); if (!organization) throw new PrismaMarketplaceError(404, "NOT_FOUND");
    const [instructor, enrollment] = await Promise.all([
      this.prisma.user.findFirst({ where: { id: course.ownerId, status: "active" }, select: { displayName: true } }),
      actorId ? this.prisma.enrollment.findFirst({ where: { tenantId: course.tenantId, courseId: course.id, studentId: actorId, status: { in: ["active", "completed"] } }, select: { id: true, status: true } }) : null,
    ]);
    return { course: this.safe(course, organization.name, instructor?.displayName), lessons: course.lessons.map((lesson) => ({ ...lesson, sectionId: lesson.sectionId ?? null })), sections: course.sections.map((section) => ({ id: section.id, title: section.title, description: section.description, position: section.position })), enrollment };
  }
}
