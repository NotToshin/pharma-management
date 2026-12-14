import { Request, Response, NextFunction } from "express";
import { AppError } from "./AppError";

/**
 * Final catch-all for requests that no route matched.
 *
 * Mounted in `app.ts` after every API route (including `GET /`, `GET /api` and
 * `GET /api/health`) and immediately before `globalErrorHandler`, so it covers
 * every HTTP method and every path. It never writes a response itself: it throws
 * an operational `AppError(404)`, which lets the existing global handler render
 * the project's standard error envelope:
 *
 *   { "success": false, "statusCode": 404, "status": "fail",
 *     "message": "Route not found: GET /api/v1" }
 *
 * Requests that match a mounted router but no route inside it are still handled
 * by that router's middleware first; an unauthenticated call to a guarded
 * router therefore returns 401, not 404.
 */
export const notFoundHandler = (
  req: Request,
  _res: Response,
  next: NextFunction
): void => {
  // `originalUrl` preserves the query string; strip control characters so a
  // crafted URL cannot break the JSON/log output.
  const target = (req.originalUrl || req.path || "/").replace(
    /[\u0000-\u001f\u007f]/g,
    ""
  );

  next(new AppError(`Route not found: ${req.method} ${target}`, 404));
};
