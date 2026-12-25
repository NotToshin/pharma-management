import { randomUUID } from "node:crypto";
import { trace, SpanStatusCode } from "@opentelemetry/api";
import type { RequestHandler } from "express";

// Preserve native import() for the ESM-only SDK on CommonJS serverless runtimes.
const tracing = process.env.VERCEL || process.env.OTEL_EXPORTER_OTLP_ENDPOINT
  ? import("@vercel/otel")
      .then(({ registerOTel }) => registerOTel({ serviceName: "ak-pharma-api" }))
      .catch(() => console.warn(JSON.stringify({ event: "tracing.init_failed" })))
  : undefined;

export const observe: RequestHandler = async (req, res, next) => {
  if (tracing) await tracing;
  const id = randomUUID();
  const start = Date.now();
  res.setHeader("X-Request-Id", id);
  trace.getTracer("ak-pharma").startActiveSpan("api.request", span => {
    let done = false;
    const end = () => {
      if (done) return;
      done = true;
      const route = req.route?.path?.toString() || "unmatched";
      const status = res.writableFinished ? res.statusCode : 499;
      span.updateName(req.method + " " + route);
      span.setAttributes({ "http.route": route, "http.request.method": req.method, "http.response.status_code": status, "request.id": id });
      if (status >= 500) span.setStatus({ code: SpanStatusCode.ERROR });
      if (process.env.NODE_ENV !== "test") console.log(JSON.stringify({
        event: "api.request", requestId: id, traceId: span.spanContext().traceId,
        method: req.method, route, status, durationMs: Date.now() - start,
      }));
      span.end();
    };
    res.once("finish", end);
    res.once("close", end);
    next();
  });
};
