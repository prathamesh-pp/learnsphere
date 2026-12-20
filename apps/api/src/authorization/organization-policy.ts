import type { OrganizationRole } from "@lms/shared";

const rolePermissions: Record<OrganizationRole, readonly string[]> = {
  STUDENT: ["organization.read", "course.read"],
  INSTRUCTOR: ["organization.read", "course.read", "course.create", "course.manage.own"],
  RECRUITER: ["organization.read", "jobs.read", "jobs.manage", "applications.read", "applications.manage", "interviews.manage"],
  HIRING_MANAGER: ["organization.read", "jobs.read", "applications.read", "applications.manage", "interviews.manage"],
  RECRUITMENT_REVIEWER: ["organization.read", "jobs.read", "applications.read"],
  RECRUITMENT_ADMIN: ["organization.read", "jobs.read", "jobs.manage", "applications.read", "applications.manage", "interviews.manage", "company.profile.manage"],
  MENTOR: ["organization.read"],
  COMPANY_ADMIN: ["organization.read", "organization.manage", "member.manage", "member.invite", "course.read", "course.create", "course.manage", "jobs.read", "jobs.manage", "applications.read", "applications.manage", "interviews.manage", "company.profile.manage"],
  ORGANIZATION_ADMIN: ["organization.read", "organization.manage", "member.manage", "member.invite", "course.read", "course.create", "course.manage", "jobs.read", "jobs.manage", "applications.read", "applications.manage", "interviews.manage", "company.profile.manage"],
};

export function rolesAllow(roles: readonly string[], permission: string): boolean {
  return roles.some((role) => Object.hasOwn(rolePermissions, role) && rolePermissions[role as OrganizationRole].includes(permission));
}
