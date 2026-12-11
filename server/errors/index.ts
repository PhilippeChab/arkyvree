import * as Sentry from "@sentry/bun";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";

import { RulesError, type RulesIssue } from "@/engine/index.ts";
import { isDevelopment } from "@/server/environment.ts";

type Code = 400 | 401 | 403 | 404 | 409 | 422 | 429 | 500;

/** Body of every API error response. */
export interface ErrorJson {
  cause: string;
  error: string;
  issues?: RulesIssue[];
  message: string;
}

export const STALE_ENTITY_MESSAGE = "This was modified by someone else. Please refresh and try again.";

class BaseError extends Error {
  private static fromRefusal({ refusal, message, issues }: RulesError) {
    switch (refusal) {
      case "conflict":
        return new ConflictError(message);
      case "invalid":
        return new BadRequestError(message, { issues });
      case "not-found":
        return new NotFoundError(message);
      case "unprocessable":
        return new UnprocessableEntityError(message);
    }
  }

  /** An error of the server's own: a ruleset's refusal as the error of its kind, anything else an internal one. */
  static fromError(error: Error) {
    if (error instanceof RulesError) return BaseError.fromRefusal(error);
    return new InternalError(error.message, { cause: error.cause });
  }

  code!: Code;
}

export class BadRequestError extends BaseError {
  constructor(message = "Bad Request", options?: ErrorOptions & { issues?: ErrorJson["issues"] }) {
    super(message, options);
    this.name = "BadRequestError";
    this.cause = this.cause ?? "badRequest";
    this.code = 400;
    this.issues = options?.issues;
  }

  issues?: ErrorJson["issues"];
}

/**
 * The request's session or key is gone, or a signed-out request's credentials are wrong. The client signs a session out
 * on it, so a signed-in request never answers it for what its user typed (`withSignedInRefusal`).
 */
export class UnauthorizedError extends BaseError {
  constructor(message = "Unauthorized", options?: ErrorOptions) {
    super(message, options);
    this.name = "UnauthorizedError";
    this.cause = this.cause ?? "unauthorized";
    this.code = 401;
  }
}

/** A sign-in whose email isn't verified yet: the client sends its user to verify it, by this name. */
export class EmailNotVerifiedError extends UnauthorizedError {
  constructor(message = "Email not verified", options?: ErrorOptions) {
    super(message, options);
    this.name = "EmailNotVerifiedError";
  }
}

export class ForbiddenError extends BaseError {
  constructor(message = "Forbidden", options?: ErrorOptions) {
    super(message, options);
    this.name = "ForbiddenError";
    this.cause = this.cause ?? "forbidden";
    this.code = 403;
  }
}

export class NotFoundError extends BaseError {
  constructor(message = "Not found", options?: ErrorOptions) {
    super(message, options);
    this.name = "NotFoundError";
    this.cause = this.cause ?? "notFound";
    this.code = 404;
  }
}

export class ConflictError extends BaseError {
  constructor(message = "Conflict", options?: ErrorOptions) {
    super(message, options);
    this.name = "ConflictError";
    this.cause = this.cause ?? "conflict";
    this.code = 409;
  }
}

/** A write that gave up on a lock, or deadlocked: it changed nothing, and can be sent again. */
export class BusyError extends ConflictError {
  constructor(message = "Busy", options?: ErrorOptions) {
    super(message, options);
    this.name = "BusyError";
  }
}

export class UnprocessableEntityError extends BaseError {
  constructor(message = "Unprocessable entity", options?: ErrorOptions) {
    super(message, options);
    this.name = "UnprocessableEntityError";
    this.cause = this.cause ?? "unprocessableEntity";
    this.code = 422;
  }
}

export class TooManyRequestsError extends BaseError {
  constructor(message = "Too many requests", options?: ErrorOptions) {
    super(message, options);
    this.name = "TooManyRequestsError";
    this.cause = this.cause ?? "tooManyRequests";
    this.code = 429;
  }
}

export class InternalError extends BaseError {
  constructor(message = "Internal Error", options?: ErrorOptions) {
    super(message, options);
    this.name = "InternalError";
    this.cause = this.cause ?? "internal";
    this.code = 500;
  }
}

/**
 * What a request answers when its route or a service throws: the error in the API's envelope, with its status. Hono's
 * own refusal (an `HTTPException`, such as a cross-site write the CSRF check refuses with 403) keeps its status code.
 */
export function toErrorResponse(err: Error, c: Context) {
  if (err instanceof HTTPException) {
    if (err.status === 403) return c.json({ error: "Forbidden", cause: "forbidden", message: "Forbidden" }, 403);
    const message = err.message || "Request failed";
    return c.json({ error: "HTTPException", cause: `http_${err.status}`, message }, err.status);
  }
  const [error, code] = toJson(err);
  return c.json(error, code);
}

export function toJson(error: Error): [ErrorJson, Code] {
  const baseError = error instanceof BaseError ? error : BaseError.fromError(error);

  const isDev = isDevelopment();

  if (baseError.code === 500) {
    console.error(`[api] ${isDev ? error.stack || error.message : error.message}`);
    Sentry.captureException(error);
  }

  const errorJson: ErrorJson =
    isDev || baseError.code !== 500
      ? { error: baseError.name, cause: (baseError.cause || "") as string, message: baseError.message }
      : { error: "InternalError", cause: "internal", message: "Internal Server Error" };

  if ("issues" in baseError && Array.isArray(baseError.issues)) errorJson.issues = baseError.issues;

  return [errorJson, baseError.code];
}
