import { Schema, model } from "mongoose";

const id = (ref: string) => ({ type: Schema.Types.ObjectId, ref, required: true });
const timestamps = { timestamps: true, versionKey: false } as const;

const companyProfileSchema = new Schema({
  organizationId: { ...id("Organization"), unique: true, immutable: true },
  displayName: { type: String, required: true, trim: true, maxlength: 120 },
  description: { type: String, trim: true, maxlength: 5000, default: "" },
  website: { type: String, trim: true, maxlength: 500 },
  industry: { type: String, trim: true, maxlength: 100, default: "" },
  sizeRange: { type: String, enum: ["1-10", "11-50", "51-200", "201-500", "501-1000", "1000+", "undisclosed"], default: "undisclosed" },
  headquarters: { type: String, trim: true, maxlength: 160, default: "" },
  operatingLocations: { type: [String], default: [] },
  companyType: { type: String, trim: true, maxlength: 80, default: "" },
  logoReference: { type: String, maxlength: 200 },
  public: { type: Boolean, default: true },
}, timestamps);
companyProfileSchema.index({ displayName: 1 });
export const JobCompanyProfileModel = model("JobCompanyProfile", companyProfileSchema);

const questionSchema = new Schema({ id: { type: String, required: true, maxlength: 40 }, prompt: { type: String, required: true, trim: true, maxlength: 500 }, required: { type: Boolean, default: true }, type: { type: String, enum: ["text", "boolean"], default: "text" } }, { _id: false });
const compensationSchema = new Schema({ currency: { type: String, enum: ["INR", "USD", "EUR", "GBP", "CAD", "AUD", "OTHER"], default: "INR" }, minimum: { type: Number, min: 0 }, maximum: { type: Number, min: 0 }, period: { type: String, enum: ["annual", "monthly", "hourly", "stipend"] } }, { _id: false });
const jobListingSchema = new Schema({
  organizationId: id("Organization"), createdBy: id("User"), updatedBy: id("User"),
  title: { type: String, required: true, trim: true, maxlength: 160 }, description: { type: String, required: true, trim: true, maxlength: 12000 },
  responsibilities: { type: [String], default: [] }, qualifications: { type: [String], default: [] }, preferredQualifications: { type: [String], default: [] }, skills: { type: [String], default: [] },
  employmentType: { type: String, enum: ["full_time", "part_time", "contract", "temporary", "internship"], required: true }, opportunityType: { type: String, enum: ["JOB", "INTERNSHIP"], required: true },
  experienceMinimum: { type: Number, min: 0, max: 60, default: 0 }, experienceMaximum: { type: Number, min: 0, max: 60, default: 0 }, educationRequirements: { type: [String], default: [] },
  location: { type: String, trim: true, maxlength: 160, default: "" }, locationNormalized: { type: String, maxlength: 160, default: "" }, locations: { type: [String], default: [] }, workMode: { type: String, enum: ["remote", "hybrid", "onsite"], required: true }, openings: { type: Number, min: 1, max: 10000, default: 1 },
  compensation: compensationSchema, benefits: { type: [String], default: [] }, applicationDeadline: Date, startDate: Date,
  applicationInstructions: { type: String, maxlength: 3000, default: "" }, applicationQuestions: { type: [questionSchema], default: [] },
  status: { type: String, enum: ["DRAFT", "PENDING_REVIEW", "PUBLISHED", "PAUSED", "CLOSED", "ARCHIVED", "REJECTED"], default: "DRAFT", required: true },
  moderationReason: { type: String, maxlength: 1000 }, publishedAt: Date, mutationVersion: { type: Number, default: 0 },
}, timestamps);
jobListingSchema.index({ status:  1, createdAt: -1, _id: -1 });
jobListingSchema.index({ organizationId: 1, status: 1, updatedAt: -1, _id: -1 });
jobListingSchema.index({ status: 1, opportunityType: 1, workMode: 1, createdAt: -1, _id: -1 });
jobListingSchema.index({ status: 1, locationNormalized: 1, createdAt: -1, _id: -1 });
jobListingSchema.index({ status: 1, applicationDeadline: 1, _id: 1 });
jobListingSchema.index({ title: "text", description: "text", skills: "text" }, { weights: { title: 5, skills: 3, description: 1 }, name: "jobs_text" });
export const JobListingModel = model("JobListing", jobListingSchema);

const applicationAnswerSchema = new Schema({ questionId: { type: String, required: true }, answer: { type: String, maxlength: 4000, default: "" } }, { _id: false });
export const APPLICATION_STATUSES = ["SUBMITTED", "UNDER_REVIEW", "SHORTLISTED", "INTERVIEW", "SELECTED", "OFFERED", "HIRED", "REJECTED", "WITHDRAWN"] as const;
const jobApplicationSchema = new Schema({
  listingId: id("JobListing"), organizationId: id("Organization"), candidateId: id("User"),
  coverLetter: { type: String, maxlength: 5000, default: "" }, resumeReference: { type: String, maxlength: 200 }, answers: { type: [applicationAnswerSchema], default: [] },
  status: { type: String, enum: APPLICATION_STATUSES, default: "SUBMITTED", required: true }, version: { type: Number, default: 0 }, submittedAt: { type: Date, default: Date.now }, withdrawnAt: Date,
}, timestamps);
jobApplicationSchema.index({ listingId: 1, candidateId: 1 }, { unique: true });
jobApplicationSchema.index({ candidateId: 1, createdAt: -1, _id: -1 });
jobApplicationSchema.index({ organizationId: 1, listingId: 1, status: 1, createdAt: -1, _id: -1 });
export const JobApplicationModel = model("JobApplication", jobApplicationSchema);

const applicationEventSchema = new Schema({ applicationId: id("JobApplication"), organizationId: id("Organization"), actorId: id("User"), fromStatus: { type: String, enum: APPLICATION_STATUSES }, toStatus: { type: String, enum: APPLICATION_STATUSES }, kind: { type: String, enum: ["submitted", "status_changed", "withdrawn"], required: true }, candidateVisible: { type: Boolean, default: true }, note: { type: String, maxlength: 1000 } }, timestamps);
applicationEventSchema.index({ applicationId: 1, createdAt: -1, _id: -1 });
export const JobApplicationEventModel = model("JobApplicationEvent", applicationEventSchema);

const applicationNoteSchema = new Schema({ applicationId: id("JobApplication"), organizationId: id("Organization"), authorId: id("User"), body: { type: String, required: true, maxlength: 4000 } }, timestamps);
applicationNoteSchema.index({ organizationId: 1, applicationId: 1, createdAt: -1, _id: -1 });
export const JobApplicationNoteModel = model("JobApplicationNote", applicationNoteSchema);

const savedJobSchema = new Schema({ userId: id("User"), listingId: id("JobListing") }, timestamps);
savedJobSchema.index({ userId: 1, listingId: 1 }, { unique: true });
savedJobSchema.index({ userId: 1, createdAt: -1, _id: -1 });
export const SavedJobModel = model("SavedJob", savedJobSchema);

const interviewSchema = new Schema({
  applicationId: id("JobApplication"), organizationId: id("Organization"), createdBy: id("User"), title: { type: String, required: true, maxlength: 160 },
  type: { type: String, enum: ["online", "phone", "in_person"], required: true }, startsAt: { type: Date, required: true }, durationMinutes: { type: Number, min: 15, max: 480, required: true }, timezone: { type: String, required: true, maxlength: 80 },
  location: { type: String, maxlength: 500 }, meetingDetails: { type: String, maxlength: 1000 }, candidateInstructions: { type: String, maxlength: 2000, default: "" }, interviewerIds: { type: [Schema.Types.ObjectId], default: [] },
  status: { type: String, enum: ["SCHEDULED", "CANCELLED", "COMPLETED"], default: "SCHEDULED" }, internalFeedback: { type: String, maxlength: 4000 }, candidateFeedback: { type: String, maxlength: 2000 },
}, timestamps);
interviewSchema.index({ organizationId: 1, startsAt: 1, _id: 1 });
interviewSchema.index({ applicationId: 1, startsAt: 1 });
export const JobInterviewModel = model("JobInterview", interviewSchema);
