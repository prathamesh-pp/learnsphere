import { createHash, createHmac, randomBytes } from "node:crypto";

export const SESSION_COOKIE = "learnsphere_session";
export const PRODUCTION_SESSION_COOKIE = "__Host-learnsphere_session";
export const sha256 = (value: string): string => createHash("sha256").update(value).digest("hex");
export const createOpaqueToken = (): string => randomBytes(32).toString("base64url");
export const deriveCsrfToken = (sessionToken: string, key: Buffer): string => createHmac("sha256", key).update("learnsphere/csrf/v1\0").update(sessionToken).digest("base64url");
