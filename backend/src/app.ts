import express, { Application, Request, Response } from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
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

const app: Application = express();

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
    "x-user-email",
    "x-user-name",
    "x-user-role",
  ],
  credentials: true,
};

// --- Core Middlewares ---
app.use(cors(corsOptions));
app.options("*", cors(corsOptions));
app.use(express.json());
app.use(cookieParser());
app.use(actorContextMiddleware);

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

// --- Register API Modules ---
// Authentication & Token Lifecycle
app.use("/api/auth", authRoutes);
app.use("/auth", authRoutes);

// Signed Cloudinary upload signatures (authenticated)
app.use("/api/uploads", uploadRoutes);

// RBAC Permissions & Roles Matrix
app.use("/api/rbac", rbacRoutes);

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

// Dedicated Health Check Endpoint (Both with and without /api prefix)
app.get(["/api/health", "/health"], (req: Request, res: Response) => {
  res.status(200).json({
    status: "online",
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

// Handle 404 (Not Found) routes
app.use(notFoundHandler);

// Global Error Handler (intercepts all errors)
app.use(globalErrorHandler);

export default app;
export { app };
