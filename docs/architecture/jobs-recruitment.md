# Jobs and recruitment module

The recruitment module is available through the authenticated API at `/api/v1` and the web routes `/jobs`, `/jobs/saved`, `/jobs/:jobId`, `/applications`, `/profile/career`, `/recruiter`, `/recruiter/interviews`, and `/admin/jobs`.

## Records and ownership

- `jobCompanyProfiles` is unique per company `organizationId`. It stores the public recruitment profile separately from organization membership data.
- `jobListings` is organization-owned and records its creator/updater, review state, application deadline, searchable fields, and optimistic `mutationVersion`.
- `jobApplications` is unique on `(listingId, candidateId)`. It stores candidate answers and a state/version. Status history uses `jobApplicationEvents`; private recruiter notes use `jobApplicationNotes` and are never returned from candidate history.
- `savedJobs` is unique on `(userId, listingId)`.
- `jobInterviews` stores timezone-aware schedules and separate internal feedback/interviewer references. Candidate responses omit internal fields.
- Career data extends the existing social profile, so profile privacy and recruiter discovery are explicit fields rather than a second competing candidate profile.

Indexes are declared by each Mongoose model and checked at startup by the database index health check. Search supports bounded keyword, company, location, skill, opportunity, work mode, and employment type filters with stable `(createdAt, _id)` cursor paging. The text index covers listing title, description, and skills.

## Roles and authorization

All recruiter endpoints require an active membership in the target company organization and the corresponding organization permission. The API derives tenant ownership from that membership and scopes every listing/application/interview lookup to the resulting organization ID. The frontend only presents workflows; the API remains authoritative. `RECRUITER`, `HIRING_MANAGER`, `RECRUITMENT_REVIEWER`, and `RECRUITMENT_ADMIN` are tenant roles. Company/organization administrators retain organization-wide permissions. Platform listing moderation is a separate platform permission and uses the platform-admin middleware (including its configured MFA policy).

Applications are visible to authorized recruiters of their owning company. Candidate profile details are included only for public profiles or profiles that explicitly enable recruiter discovery. Candidates see only their own applications, candidate-visible status events, and interview instructions. Recruiter-only notes and internal interview details are not exposed to candidate endpoints. State changes use optimistic versions and are audited. Listing publication requires platform review; application and interview changes notify the candidate through the existing in-app notification system and respect its jobs preference.

## Current workflow

Candidates can maintain a career profile, search and save published roles, apply with a cover letter and listing-specific answers, track status history, and withdraw while the application remains in an allowed stage. Recruiters can manage a company recruitment profile, create/update drafts, submit listings for review, pause/resume/close/archive them, review applications, add private notes, advance candidate states, and schedule interviews. Platform moderators can approve or reject listings with a recorded reason.

## Deferred

Private resume upload and controlled recruiter download are deferred. The API rejects a resume reference because the current private-media subsystem is bound to course/lesson ownership; reusing it for resumes without user-owned access rules would expose candidate data. The application UI states this limitation. Scheduled job alerts, background email delivery, relevance ranking beyond MongoDB text search, bulk applicant actions, and interviewer availability/calendar integration are also not implemented. In-app alerts are event-triggered only; no scheduled alert worker exists.
