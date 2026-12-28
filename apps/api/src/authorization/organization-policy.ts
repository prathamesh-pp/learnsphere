import type { OrganizationRole } from "@lms/shared";

const rolePermissions: Record<OrganizationRole, readonly string[]> = {
  STUDENT: ["organization.read", "course.read", "batch.read"],
  INSTRUCTOR: ["organization.read", "course.read", "course.create", "course.manage.own", "batch.read"],
  RECRUITER: [],
  HIRING_MANAGER: [],
  RECRUITMENT_REVIEWER: [],
  RECRUITMENT_ADMIN: [],
  PLACEMENT_COORDINATOR: ["organization.read", "course.read", "batch.read", "placement.read", "placement.manage", "placement.applications.read", "placement.applications.manage", "placement.interviews.manage", "placement.reports.read"],
  MENTOR: [],
  COMPANY_ADMIN: [],
  ORGANIZATION_ADMIN: ["organization.read", "organization.manage", "organization.members.read", "organization.certificates.read", "member.manage", "member.invite", "course.read", "course.create", "course.manage", "batch.read", "batch.manage", "jobs.read", "jobs.manage", "applications.read", "applications.manage", "interviews.manage", "company.profile.manage", "placement.read", "placement.manage", "placement.applications.read", "placement.applications.manage", "placement.interviews.manage", "placement.reports.read"],
};

export function rolesAllow(roles: readonly string[], permission: string): boolean {
  return roles.some((role) => Object.hasOwn(rolePermissions, role) && rolePermissions[role as OrganizationRole].includes(permission));
}
