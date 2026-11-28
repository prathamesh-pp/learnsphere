import { Schema, model } from "mongoose";

const timestamps = { timestamps: true, versionKey: false } as const;
const id = () => ({ type: Schema.Types.ObjectId, ref: "User", required: true });

const careerSchema = new Schema({
  preferredLocations: { type: [String], default: [] },
  skillLevels: { type: [{ skill: { type: String, maxlength: 80 }, level: { type: String, enum: ["beginner", "intermediate", "advanced", "expert"] } }], default: [] },
  projects: { type: [{ name: { type: String, maxlength: 120 }, description: { type: String, maxlength: 1000 }, url: { type: String, maxlength: 500 } }], default: [] },
  certifications: { type: [String], default: [] }, languages: { type: [String], default: [] },
  employmentStatus: { type: String, enum: ["student", "seeking", "employed", "career_break", "other"] }, yearsExperience: { type: Number, min: 0, max: 60 },
  jobPreferences: { opportunityTypes: { type: [String], enum: ["JOB", "INTERNSHIP"], default: [] }, workModes: { type: [String], enum: ["remote", "hybrid", "onsite"], default: [] }, locations: { type: [String], default: [] }, skills: { type: [String], default: [] }, active: { type: Boolean, default: true } },
  availability: { noticePeriodDays: { type: Number, min: 0, max: 365 }, availableFrom: Date },
  expectedCompensation: { currency: { type: String, maxlength: 3, default: "INR" }, minimum: Number, maximum: Number, period: { type: String, enum: ["annual", "monthly", "hourly", "stipend"] } },
  recruiterDiscovery: { type: Boolean, default: false },
}, { _id: false });
const profileSchema = new Schema({
  userId: { ...id(), unique: true, immutable: true }, headline: { type: String, trim: true, maxlength: 160, default: "" }, bio: { type: String, trim: true, maxlength: 4000, default: "" }, location: { type: String, trim: true, maxlength: 120 },
  locationVisibility: { type: String, enum: ["public", "connections", "private"], default: "private" }, visibility: { type: String, enum: ["public", "connections", "private"], default: "public" },
  skills: { type: [String], default: [] }, education: { type: [String], default: [] }, experience: { type: [String], default: [] }, links: { type: [{ label: { type: String, maxlength: 40 }, url: { type: String, maxlength: 500 } }], default: [] },
  career: { type: careerSchema, default: () => ({}) },
}, timestamps);
export const SocialProfileModel = model("SocialProfile", profileSchema);

const relationSchema = new Schema({ fromUserId: id(), toUserId: id(), kind: { type: String, enum: ["follow", "connection", "block"], required: true }, status: { type: String, enum: ["pending", "accepted"], default: "accepted" } }, timestamps);
relationSchema.index({ fromUserId: 1, toUserId: 1, kind: 1 }, { unique: true }); relationSchema.index({ toUserId: 1, kind: 1, status: 1, createdAt: -1 }); relationSchema.index({ fromUserId: 1, kind: 1, status: 1, createdAt: -1 });
export const SocialRelationModel = model("SocialRelation", relationSchema);

const postSchema = new Schema({ authorId: id(), body: { type: String, required: true, trim: true, maxlength: 5000 }, visibility: { type: String, enum: ["public", "connections", "organization"], default: "public" }, organizationId: { type: Schema.Types.ObjectId, ref: "Organization" }, communityId: { type: Schema.Types.ObjectId, ref: "Community" }, attachmentReferences: { type: [String], default: [] }, editedAt: Date, removedAt: Date, pinned: { type: Boolean, default: false } }, timestamps);
postSchema.index({ visibility: 1, createdAt: -1, _id: -1 }); postSchema.index({ authorId: 1, createdAt: -1, _id: -1 }); postSchema.index({ communityId: 1, createdAt: -1, _id: -1 });
export const SocialPostModel = model("SocialPost", postSchema);

const commentSchema = new Schema({ postId: { type: Schema.Types.ObjectId, ref: "SocialPost", required: true }, authorId: id(), parentId: { type: Schema.Types.ObjectId, ref: "SocialComment" }, body: { type: String, required: true, trim: true, maxlength: 2000 }, editedAt: Date, removedAt: Date }, timestamps);
commentSchema.index({ postId: 1, createdAt: 1, _id: 1 }); export const SocialCommentModel = model("SocialComment", commentSchema);

const communitySchema = new Schema({ ownerId: id(), organizationId: { type: Schema.Types.ObjectId, ref: "Organization" }, name: { type: String, required: true, trim: true, maxlength: 100 }, description: { type: String, maxlength: 2000, default: "" }, privacy: { type: String, enum: ["public", "private"], required: true }, rules: { type: String, maxlength: 4000, default: "" }, membershipVersion: { type: Number, default: 0 } }, timestamps);
communitySchema.index({ privacy: 1, createdAt: -1 }); export const CommunityModel = model("Community", communitySchema);
const membershipSchema = new Schema({ communityId: { type: Schema.Types.ObjectId, ref: "Community", required: true }, userId: id(), role: { type: String, enum: ["OWNER", "MODERATOR", "MEMBER"], required: true }, status: { type: String, enum: ["pending", "active", "removed"], default: "active" } }, timestamps);
membershipSchema.index({ communityId: 1, userId: 1 }, { unique: true }); membershipSchema.index({ userId: 1, status: 1 }); export const CommunityMembershipModel = model("CommunityMembership", membershipSchema);

const conversationSchema = new Schema({ creatorId: id(), title: { type: String, trim: true, maxlength: 100 }, group: { type: Boolean, default: false }, lastMessageAt: Date }, timestamps); export const ConversationModel = model("Conversation", conversationSchema);
const conversationMemberSchema = new Schema({ conversationId: { type: Schema.Types.ObjectId, ref: "Conversation", required: true }, userId: id(), role: { type: String, enum: ["OWNER", "MEMBER"], default: "MEMBER" }, lastReadAt: Date, muted: { type: Boolean, default: false }, archived: { type: Boolean, default: false } }, timestamps);
conversationMemberSchema.index({ conversationId:  1, userId: 1 }, { unique: true }); conversationMemberSchema.index({ userId: 1, archived: 1, updatedAt: -1 }); export const ConversationMemberModel = model("ConversationMember", conversationMemberSchema);
const messageSchema = new Schema({ conversationId: { type: Schema.Types.ObjectId, ref: "Conversation", required: true }, senderId: id(), body: { type: String, required: true, maxlength: 5000 }, replyToId: { type: Schema.Types.ObjectId, ref: "SocialMessage" }, editedAt: Date, deletedAt: Date }, timestamps);
messageSchema.index({ conversationId: 1, createdAt: -1, _id: -1 }); export const SocialMessageModel = model("SocialMessage", messageSchema);

const notificationSchema = new Schema({ userId: id(), actorId: { type: Schema.Types.ObjectId, ref: "User" }, kind: { type: String, required: true }, resourceId: { type: Schema.Types.ObjectId }, dedupeKey: { type: String, required: true }, readAt: Date }, timestamps);
notificationSchema.index({ userId: 1, dedupeKey: 1 }, { unique: true }); notificationSchema.index({ userId: 1, readAt: 1, createdAt: -1 }); export const SocialNotificationModel = model("SocialNotification", notificationSchema);
const notificationPreferenceSchema = new Schema({ userId: { ...id(), unique: true, immutable: true }, follows: { type: Boolean, default: true }, connections: { type: Boolean, default: true }, mentions: { type: Boolean, default: true }, comments: { type: Boolean, default: true }, messages: { type: Boolean, default: true }, communities: { type: Boolean, default: true }, jobs: { type: Boolean, default: true }, qa: { type: Boolean, default: true } }, timestamps);
export const SocialNotificationPreferenceModel = model("SocialNotificationPreference", notificationPreferenceSchema);
const reportSchema = new Schema({ reporterId: id(), targetType: { type: String, enum: ["user", "post", "comment", "message", "community"], required: true }, targetId: { type: Schema.Types.ObjectId, required: true }, reason: { type: String, maxlength: 1000, required: true }, status: { type: String, enum: ["open", "reviewed", "resolved", "dismissed"], default: "open" }, resolution: { type: String, maxlength: 1000 } }, timestamps);
reportSchema.index({ reporterId: 1, targetType: 1, targetId: 1 }, { unique: true }); reportSchema.index({ status: 1, createdAt: 1 }); export const SocialReportModel = model("SocialReport", reportSchema);
