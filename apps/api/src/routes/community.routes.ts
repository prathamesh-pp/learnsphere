import { Router } from "express";
import type { AppConfig } from "../config/env.js";
import { createAuthenticatedRouter } from "./authenticated.router.js";
import { communityController as c } from "../controllers/community.controller.js";
import { validateBody } from "../middleware/validate.middleware.js";
import { createAuthRateLimiter } from "../middleware/auth-rate-limit.middleware.js";
import { commentSchema, communitySchema, connectionResponseSchema, conversationSchema, membershipResponseSchema, messageSchema, notificationPreferencesSchema, postSchema, profileSchema, reportSchema } from "../validators/community.validators.js";
export function createCommunityRouter(config: AppConfig): Router {
  const router = createAuthenticatedRouter(config); const postLimit = createAuthRateLimiter(20, 60_000), messageLimit = createAuthRateLimiter(60, 60_000), relationshipLimit = createAuthRateLimiter(20, 60_000), reportLimit = createAuthRateLimiter(5, 60_000);
  for (const name of ["userId", "requestId", "postId", "commentId", "communityId", "conversationId", "messageId", "notificationId"]) router.param(name, (_req, res, next, value) => { if (!/^[a-f\d]{24}$/i.test(value)) { res.status(404).json({ error: { code: "NOT_FOUND", message: "The requested resource was not found." } }); return; } next(); });
  router.get("/social/profile", c.profile); router.get("/social/profile/:userId", c.profile); router.get("/social/profiles/:userId", c.profile); router.put("/social/profile", validateBody(profileSchema), c.saveProfile);
  router.get("/social/people", c.people); router.post("/social/users/:userId/follow", relationshipLimit, c.follow); router.delete("/social/users/:userId/follow", c.unfollow);
  router.post("/social/users/:userId/connections", relationshipLimit, c.connection); router.post("/social/connection-requests/:requestId/respond", validateBody(connectionResponseSchema), c.respondConnection);
  router.get("/social/connection-requests", c.connectionRequests); router.get("/social/connections", c.connections); router.delete("/social/connection-requests/:requestId", c.cancelOrRemoveConnection);
  router.post("/social/users/:userId/block", c.block); router.delete("/social/users/:userId/block", c.unblock);
  router.get("/social/feed", c.feed); router.post("/social/posts", postLimit, validateBody(postSchema), c.createPost); router.patch("/social/posts/:postId", validateBody(postSchema), c.updatePost); router.delete("/social/posts/:postId", c.deletePost);
  router.get("/social/posts/:postId/comments", c.comments); router.post("/social/posts/:postId/comments", postLimit, validateBody(commentSchema), c.comment); router.patch("/social/comments/:commentId", validateBody(commentSchema), c.updateComment); router.delete("/social/comments/:commentId", c.deleteComment);
  router.get("/communities", c.communities); router.post("/communities", postLimit, validateBody(communitySchema), c.createCommunity); router.post("/communities/:communityId/membership", c.joinCommunity); router.get("/communities/:communityId/members", c.communityMembers); router.get("/communities/:communityId/membership-requests", c.membershipRequests); router.post("/communities/:communityId/membership-requests/:userId/respond", validateBody(membershipResponseSchema), c.respondMembership); router.delete("/communities/:communityId/members/:userId", c.removeCommunityMember);
  router.get("/conversations", c.conversations); router.post("/conversations", relationshipLimit, validateBody(conversationSchema), c.createConversation); router.get("/conversations/:conversationId/messages", c.messages); router.post("/conversations/:conversationId/messages", messageLimit, validateBody(messageSchema), c.sendMessage); router.post("/conversations/:conversationId/read", c.readConversation);
  router.patch("/messages/:messageId", validateBody(messageSchema), c.editMessage); router.delete("/messages/:messageId", c.deleteMessage);
  router.get("/notifications", c.notifications); router.post("/notifications/:notificationId/read", c.readNotification); router.post("/notifications/read-all", c.readAllNotifications); router.get("/notifications/preferences", c.notificationPreferences); router.put("/notifications/preferences", validateBody(notificationPreferencesSchema), c.notificationPreferences); router.post("/social/reports", reportLimit, validateBody(reportSchema), c.report);
  return router;
}
