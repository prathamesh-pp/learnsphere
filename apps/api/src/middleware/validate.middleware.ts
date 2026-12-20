import type { RequestHandler } from "express";
import type { ZodType } from "zod";

const invalidInput = { error: { code: "VALIDATION_ERROR", message: "Request input is invalid." } } as const;

export function validateBody(schema: ZodType): RequestHandler {
  return (request, response, next) => {
    const parsed = schema.safeParse(request.body);
    if (!parsed.success) {
      response.status(400).json(invalidInput);
      return;
    }
    request.body = parsed.data;
    next();
  };
}

export function validateQuery(schema: ZodType, handler?: RequestHandler): RequestHandler {
  return (request, response, next) => {
    const parsed = schema.safeParse(request.query);
    if (!parsed.success) {
      response.status(400).json(invalidInput);
      return;
    }
    Object.defineProperty(request, "query", { configurable: true, enumerable: true, value: parsed.data });
    if (handler) handler(request, response, next);
    else next();
  };
}
