import assert from "node:assert/strict";
import test from "node:test";
import { commentSchema, communitySchema, conversationSchema, messageSchema, notificationPreferencesSchema, postSchema, profileSchema, reportSchema } from "../src/validators/community.validators.js";

test("social profile accepts safe https links and rejects external http links", () => {
  const profile = { headline: "Engineer", links: [{ label: "Portfolio", url: "https://example.test" }] };
  assert.equal(profileSchema.safeParse(profile).success, true);
  assert.equal(profileSchema.safeParse({ ...profile, links: [{ label: "Portfolio", url: "http://example.test" }] }).success, false);
});

test("post and message validators bound content and reject arbitrary attachment references", () => {
  assert.equal(postSchema.safeParse({ body: "Learning in public" }).success, true);
  assert.equal(postSchema.safeParse({ body: "post", attachmentReferences: ["private-asset"] }).success, false);
  assert.equal(messageSchema.safeParse({ body: "hello" }).success, true);
  assert.equal(messageSchema.safeParse({ body: " " }).success, false);
});

test("community, comment, conversation, and report input reject unknown fields", () => {
  assert.equal(communitySchema.safeParse({ name: "Study group", privacy: "private" }).success, true);
  assert.equal(commentSchema.safeParse({ body: "Helpful", parentId: "0123456789abcdef01234567" }).success, true);
  assert.equal(conversationSchema.safeParse({ memberIds: ["0123456789abcdef01234567"] }).success, true);
  assert.equal(reportSchema.safeParse({ targetType: "post", targetId: "0123456789abcdef01234567", reason: "Spam" }).success, true);
  assert.equal(reportSchema.safeParse({ targetType: "post", targetId: "0123456789abcdef01234567", reason: "Spam", reporterId: "spoof" }).success, false);
});

test("notification preferences accept known settings and reject unknown identity fields", () => {
  assert.equal(notificationPreferencesSchema.safeParse({ messages: false, comments: true }).success, true);
  assert.equal(notificationPreferencesSchema.safeParse({ userId: "spoof", messages: false }).success, false);
  assert.equal(notificationPreferencesSchema.safeParse({}).success, false);
});
