import { observe } from "./middlewares/observability";
import { dailyBackup } from "./services/backup";
import express, { Application, Request, Response } from "express";
import compression from "compression";
import cors from "cors";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import config from "./config";
import authRoutes from "./routes/authRoutes";
import uploadRoutes from "./routes/uploadRoutes";
import doctorRoutes from "./routes/doctorRoutes";
import staffRoutes from "./routes/staffRoutes";
import salaryRoutes from "./routes/salaryRoutes";
import clientRoutes from "./routes/clientRoutes";
import orderRoutes from "./routes/orderRoutes";
import treasuryRoutes from "./routes/treasuryRoutes";
import accountLedgerRoutes from "./routes/accountLedgerRoutes";
import inventoryRoutes from "./routes/inventoryRoutes";
import financeOverviewRoutes from "./routes/financeOverviewRoutes";
import profitLossRoutes from "./routes/profitLossRoutes";
import dashboardRoutes from "./routes/dashboardRoutes";
import rbacRoutes from "./routes/rbacRoutes";
import paymentRoutes from "./routes/paymentRoutes";
import collectionRoutes from "./routes/collectionRoutes";
import settlementRoutes from "./routes/settlementRoutes";
import { globalErrorHandler, notFoundHandler } from "./errors";
import { sendResponse } from "./utils/response";

import { actorContextMiddleware } from "./middlewares/actorContextMiddleware";
import { csrfProtection } from "./middlewares/csrfProtection";

import doctorVisitLogRoutes from "./routes/doctorVisitLogRoutes";
import roleRoutes from "./routes/roleRoutes";
import zoneAllocationRoutes from "./routes/zoneAllocationRoutes";
import stockAdjustmentRoutes from "./routes/stockAdjustmentRoutes";
import auditLogRoutes from "./routes/auditLogRoutes";
import territoryTargetRoutes from "./routes/territoryTargetRoutes";
import territoryAnalyticsRoutes from "./routes/territoryAnalyticsRoutes";
import territoryRoutes from "./routes/territoryRoutes";
import purchaseOrderRoutes from "./routes/purchaseOrderRoutes";
import wholesalerRoutes from "./routes/wholesalerRoutes";

const app: Application = express();

// Behind Vercel (or any single reverse proxy) this makes req.ip and req.protocol
// trustworthy. Configure with TRUST_PROXY; never read X-Forwarded-For directly.
app.set("trust proxy", config.trust_proxy);

// Credentialed CORS needs an explicit origin: `*` is invalid with cookies.
// Requests without an Origin header (server-to-server, curl, same-origin) are
// allowed; unknown browser origins get no CORS headers, so the browser blocks
// the response.
const corsOptions: cors.CorsOptions = {
  origin: (origin, callback) => {
    if (!origin || config.cors.origins.includes(origin)) {
      return callback(null, origin || true);
    }
    return callback(null, false);
  },
  methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
  allowedHeaders: [
    "Content-Type",
    "X-Requested-With",
    "Idempotency-Key",
    "x-csrf-token",
    "x-audit-reason",
    "x-reason-for-change",
  ],
  credentials: true,
};

// --- Core Middlewares ---
app.use(observe);
app.use(helmet());
app.use(compression());
app.use(cors(corsOptions));
app.options("*", cors(corsOptions));
app.use(express.json());
app.use(cookieParser());

// --- Vercel Serverless URL Normalizer ---
app.use((req, res, next) => {
  try {
    const rawUrl = req.url || "/";
    const parsedUrl = new URL(rawUrl, "http://localhost");
    const targetUrl = parsedUrl.searchParams.get("__url");

    if (targetUrl) {
      parsedUrl.searchParams.delete("__url");
      const remainingQs = parsedUrl.searchParams.toString();
      req.url = remainingQs ? `${targetUrl}?${remainingQs}` : targetUrl;
    } else if (req.headers["x-matched-path"] && !req.headers["x-matched-path"].toString().includes("index.ts")) {
      req.url = req.headers["x-matched-path"] as string;
    } else if (req.headers["x-forwarded-uri"]) {
      req.url = req.headers["x-forwarded-uri"] as string;
    } else if (req.url.startsWith("/api/index.ts")) {
      req.url = req.url.replace(/^\/api\/index\.ts/, "") || "/";
    } else if (req.url.startsWith("/index.ts")) {
      req.url = req.url.replace(/^\/index\.ts/, "") || "/";
    }
  } catch (err) {
    console.error("URL Normalizer Error:", err);
  }

  next();
});

// Double-submit CSRF for cross-site deployments (same-site uses SameSite=Lax).
// Runs after the URL normalizer so `req.path` is the real API path.
app.use(csrfProtection);

// Attribution only. Identity is attached later by authGuard from the session.
app.use(actorContextMiddleware);

// --- Register API Modules ---
// Authentication & Token Lifecycle. Mounted once: the retired `/auth` alias is
// gone so there is a single, testable surface.
app.use("/api/auth", authRoutes);

// Signed Cloudinary upload signatures (authenticated)
app.use("/api/uploads", uploadRoutes);

// RBAC Permissions & Roles Matrix (super admin only)
app.use("/api/rbac", rbacRoutes);

// Core Modules
app.use("/api/audit-logs", auditLogRoutes);
app.use("/api/territories", territoryRoutes);
app.use("/api/zone-allocations", zoneAllocationRoutes);
app.use("/api/targets", territoryTargetRoutes);
app.use("/api/territory-targets", territoryTargetRoutes);
app.use("/api/territory-analytics", territoryAnalyticsRoutes);
app.use("/api/analytics/territories", territoryAnalyticsRoutes);
app.use("/api/stock-adjustments", stockAdjustmentRoutes);
app.use("/api/procurement/orders", purchaseOrderRoutes);
app.use("/api/purchase-orders", purchaseOrderRoutes);
app.use("/api/wholesalers", wholesalerRoutes);
app.use("/api/clients", clientRoutes);
app.use("/api/orders", orderRoutes);
app.use("/api/treasury", treasuryRoutes);
app.use("/api/account-ledger", accountLedgerRoutes);
app.use("/api/inventory", inventoryRoutes);
app.use("/api/dashboard", dashboardRoutes);
app.use("/api/finance-overview", financeOverviewRoutes);
app.use("/api/profit-loss", profitLossRoutes);
app.use("/api/finance/profit-loss", profitLossRoutes);
app.use("/api/doctors", doctorRoutes);
app.use("/api/visit-logs", doctorVisitLogRoutes);
app.use("/api/doctor-visit-logs", doctorVisitLogRoutes);
app.use("/api/staff", staffRoutes);
app.use("/api/roles", roleRoutes);
app.use("/api/salary", salaryRoutes);
app.use("/api/payments", paymentRoutes);
app.use("/api/expense-vouchers", paymentRoutes);
app.use("/api/settlements", settlementRoutes);
app.use("/api/collections", collectionRoutes);
app.use("/api/delivery-collections", collectionRoutes);
app.use("/api/finance/collections", collectionRoutes);

app.get("/api/internal/daily-backup", dailyBackup);

// Dedicated Health Check Endpoint (public; both with and without /api prefix)
app.get(["/api/health", "/health"], (req: Request, res: Response) => {
  res.status(200).json({
    status: "online",
    revision: process.env.VERCEL_GIT_COMMIT_SHA,
    service: "AK Pharma Backend API",
    uptimeSeconds: process.uptime(),
    timestamp: new Date().toISOString(),
  });
});

app.get("/api", (req: Request, res: Response) => {
  sendResponse(res, 200, "AK Pharma Backend API is running!", {
    health: "/api/health",
  });
});

app.get("/", (req: Request, res: Response) => {
  res.send("AK Pharma Backend Server is running!");
});

// Final catch-all for every HTTP method and every path that no route matched.
// It must stay after all mounts and the status routes, and immediately before
// the global error handler, so unknown requests get a JSON 404 instead of an
// HTML page. Protected routers still run authGuard first (401/403).
app.use(notFoundHandler);

// Global Error Handler (intercepts all errors, including the 404 above)
app.use(globalErrorHandler);

export default app;
export { app };
