import cors from "cors";
import express from "express";
import helmet from "helmet";
import { env } from "./config/env";
import { errorHandler, notFoundHandler } from "./middleware/error-handler";
import { healthRouter } from "./routes/health";
import { categoriesRouter } from "./routes/categories";
import { customersRouter } from "./routes/customers";
import { dashboardRouter } from "./routes/dashboard";
import { employeesRouter } from "./routes/employees";
import { inventoryRouter } from "./routes/inventory";
import { inventoryOrdersRouter } from "./routes/inventory-orders";
import { ordersRouter } from "./routes/orders";
import { productsRouter } from "./routes/products";
import { suppliersRouter } from "./routes/suppliers";
import { ApiError } from "./utils/api-error";
import { authRouter } from "./routes/auth";
import { recommendationsRouter } from "./routes/recommendations";
import { requireAuthentication } from "./middleware/auth";
import { creditInvoicesRouter } from "./routes/credit-invoices";
import { supplierOrderSchedulesRouter } from "./routes/supplier-order-schedules";
import { chatsRouter } from "./routes/chats";
import { lineWebhookRouter } from "./routes/line-webhook";

export const app = express();

app.disable("x-powered-by");
app.use(helmet());
app.use(cors({
  origin(origin, callback) {
    if (!origin || env.frontendOrigins.includes(origin)) {
      callback(null, true);
      return;
    }
    callback(new ApiError(403, "Origin นี้ไม่ได้รับอนุญาต"));
  },
}));
app.use("/webhooks/line", express.raw({ type: "application/json", limit: "2mb" }), lineWebhookRouter);
app.use(express.json({ limit: "4mb" }));

app.use("/api/health", healthRouter);
app.use("/api/auth", authRouter);
app.use("/api", requireAuthentication);
app.use("/api/categories", categoriesRouter);
app.use("/api/customers", customersRouter);
app.use("/api/credit-invoices", creditInvoicesRouter);
app.use("/api/chats", chatsRouter);
app.use("/api/dashboard", dashboardRouter);
app.use("/api/employees", employeesRouter);
app.use("/api/inventory", inventoryRouter);
app.use("/api/inventory-orders", inventoryOrdersRouter);
app.use("/api/products", productsRouter);
app.use("/api/recommendations", recommendationsRouter);
app.use("/api/suppliers", suppliersRouter);
app.use("/api/supplier-order-schedules", supplierOrderSchedulesRouter);
app.use("/api/orders", ordersRouter);

app.use(notFoundHandler);
app.use(errorHandler);
