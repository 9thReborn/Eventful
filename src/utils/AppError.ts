/**
 * An error we threw on purpose, so it's safe to show its message to the client.
 * Anything that is NOT an AppError counts as a bug and becomes a generic 500.
 */
export class AppError extends Error {
  // "Parameter properties": `public readonly statusCode` in the constructor both declares
  // the field and assigns it. Shorthand for a field declaration plus `this.statusCode = statusCode`.
  constructor(
    public readonly statusCode: number,
    message: string,
    public readonly code: string = "ERROR",
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "AppError";
    // No Object.setPrototypeOf(this, AppError.prototype) needed here. That old fix only mattered
    // when compiling classes down to ES5. With target ES2023, `instanceof AppError` just works.
  }
  static badRequest(message = "Bad request", details?: unknown) {
    return new AppError(400, message, "BAD_REQUEST", details);
  }
  static unauthorized(message = "Authentication required") {
    return new AppError(401, message, "UNAUTHORIZED");
  }
  static forbidden(message = "You do not have permission to do this") {
    return new AppError(403, message, "FORBIDDEN");
  }
  static notFound(message = "Resource not found") {
    return new AppError(404, message, "NOT_FOUND");
  }
  static conflict(message: string) {
    return new AppError(409, message, "CONFLICT");
  }
  static badGateway(message = "Payment provider error, please try again") {
    return new AppError(502, message, "BAD_GATEWAY");
  }
  static tooManyRequests(
    message = "Too many requests, please try again later",
  ) {
    return new AppError(429, message, "TOO_MANY_REQUESTS");
  }
}