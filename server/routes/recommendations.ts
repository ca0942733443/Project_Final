import { Router } from "express";
import type { RowDataPacket } from "mysql2";
import { pool } from "../db/pool";
import { ApiError } from "../utils/api-error";
import { asyncHandler } from "../utils/async-handler";

interface SalesRecommendationRow extends RowDataPacket {
  productId: number;
  productName: string;
  categoryName: string;
  supplierId: number | null;
  supplierName: string | null;
  unit: string;
  weeklySalesQuantity: number;
  weeklyRevenue: number;
  currentStock: number;
  reorderPoint: number;
}

interface CustomerSummaryRow extends RowDataPacket {
  customerId: number;
  fullName: string;
  phone: string | null;
  carPlate: string | null;
  orderCount: number;
  totalSpent: number;
  lastPurchaseAt: Date | string;
  daysSinceLastPurchase: number;
}

interface CustomerProductRow extends RowDataPacket {
  customerId: number;
  productId: number;
  productName: string;
  unit: string;
  quantityPurchased: number;
  lastPurchasedAt: Date | string;
}

interface SalesWindowRow extends RowDataPacket {
  salesWindowStart: string;
  salesWindowEnd: string;
}

export const recommendationsRouter = Router();

const currentWeekStartSql = "DATE_SUB(CURDATE(), INTERVAL WEEKDAY(CURDATE()) DAY)";
const previousWeekStartSql = `DATE_SUB(${currentWeekStartSql}, INTERVAL 7 DAY)`;

function boundedInteger(value: unknown, fallback: number, minimum: number, maximum: number) {
  const parsed = Number(value ?? fallback);
  if (!Number.isInteger(parsed) || parsed < minimum || parsed > maximum) {
    throw new ApiError(400, `ค่าต้องเป็นจำนวนเต็มระหว่าง ${minimum} ถึง ${maximum}`);
  }
  return parsed;
}

function isoDate(value: Date | string | null) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

recommendationsRouter.get("/", asyncHandler(async (request, response) => {
  const inactivityDays = boundedInteger(request.query.inactivityDays, 3, 2, 365);
  const productLimit = boundedInteger(request.query.productLimit, 50, 1, 200);
  const customerLimit = boundedInteger(request.query.customerLimit, 100, 1, 500);

  const [salesWindowRows] = await pool.query<SalesWindowRow[]>(`
    SELECT
      DATE_FORMAT(${previousWeekStartSql}, '%Y-%m-%d') AS salesWindowStart,
      DATE_FORMAT(DATE_SUB(${currentWeekStartSql}, INTERVAL 1 DAY), '%Y-%m-%d') AS salesWindowEnd
  `);
  const salesWindow = salesWindowRows[0];
  if (!salesWindow) throw new ApiError(500, "ไม่สามารถคำนวณช่วงสัปดาห์ก่อนหน้าได้");

  const [salesRows] = await pool.query<SalesRecommendationRow[]>(`
    SELECT
      p.product_id AS productId,
      p.product_name AS productName,
      c.category_name AS categoryName,
      p.supplier_id AS supplierId,
      sup.supplier_name AS supplierName,
      p.base_unit AS unit,
      COALESCE(SUM(CASE WHEN s.sale_id IS NOT NULL THEN si.quantity_base ELSE 0 END), 0) AS weeklySalesQuantity,
      COALESCE(SUM(CASE WHEN s.sale_id IS NOT NULL THEN si.line_total ELSE 0 END), 0) AS weeklyRevenue,
      COALESCE(stock.stockQuantity, 0) AS currentStock,
      p.reorder_point AS reorderPoint
    FROM products p
    INNER JOIN categories c ON c.category_id = p.category_id
    LEFT JOIN suppliers sup ON sup.supplier_id = p.supplier_id
    LEFT JOIN product_units pu ON pu.product_id = p.product_id
    LEFT JOIN sale_items si ON si.product_unit_id = pu.product_unit_id
    LEFT JOIN sales s ON s.sale_id = si.sale_id
      AND s.sale_status <> 'CANCELLED'
      AND s.sold_at >= ${previousWeekStartSql}
      AND s.sold_at < ${currentWeekStartSql}
    LEFT JOIN (
      SELECT product_id, SUM(quantity_remaining_base) AS stockQuantity
      FROM product_batches
      WHERE status IN ('ACTIVE', 'NEAR_EXPIRY')
      GROUP BY product_id
    ) stock ON stock.product_id = p.product_id
    WHERE p.is_active = 1
    GROUP BY
      p.product_id, p.product_name, c.category_name, p.supplier_id, sup.supplier_name, p.base_unit,
      stock.stockQuantity, p.reorder_point
    HAVING weeklySalesQuantity > 0 OR currentStock < reorderPoint
    ORDER BY weeklySalesQuantity DESC, weeklyRevenue DESC, p.product_name ASC
    LIMIT ?
  `, [productLimit]);

  const [customerRows] = await pool.query<CustomerSummaryRow[]>(`
    SELECT
      c.customer_id AS customerId,
      c.full_name AS fullName,
      c.phone,
      c.car_plate AS carPlate,
      COUNT(DISTINCT s.sale_id) AS orderCount,
      COALESCE(SUM(s.total_amount), 0) AS totalSpent,
      MAX(s.sold_at) AS lastPurchaseAt,
      TIMESTAMPDIFF(DAY, MAX(s.sold_at), NOW()) AS daysSinceLastPurchase
    FROM customers c
    INNER JOIN sales s ON s.customer_id = c.customer_id
      AND s.sale_status <> 'CANCELLED'
    WHERE c.is_active = 1
    GROUP BY c.customer_id, c.full_name, c.phone, c.car_plate
    HAVING MAX(s.sold_at) < DATE_SUB(NOW(), INTERVAL ${inactivityDays} DAY)
    ORDER BY lastPurchaseAt ASC, c.full_name ASC
    LIMIT ?
  `, [customerLimit]);

  const customerIds = customerRows.map((customer) => customer.customerId);
  let customerProductRows: CustomerProductRow[] = [];
  if (customerIds.length > 0) {
    const placeholders = customerIds.map(() => "?").join(",");
    const [rows] = await pool.query<CustomerProductRow[]>(`
      SELECT
        s.customer_id AS customerId,
        p.product_id AS productId,
        p.product_name AS productName,
        p.base_unit AS unit,
        SUM(si.quantity_base) AS quantityPurchased,
        MAX(s.sold_at) AS lastPurchasedAt
      FROM sales s
      INNER JOIN sale_items si ON si.sale_id = s.sale_id
      INNER JOIN product_units pu ON pu.product_unit_id = si.product_unit_id
      INNER JOIN products p ON p.product_id = pu.product_id
      WHERE s.customer_id IN (${placeholders})
        AND s.sale_status <> 'CANCELLED'
      GROUP BY s.customer_id, p.product_id, p.product_name, p.base_unit
      ORDER BY s.customer_id ASC, quantityPurchased DESC, lastPurchasedAt DESC
    `, customerIds);
    customerProductRows = rows;
  }

  const productByCustomer = new Map<number, CustomerProductRow[]>();
  for (const row of customerProductRows) {
    const products = productByCustomer.get(row.customerId) ?? [];
    if (products.length < 5) products.push(row);
    productByCustomer.set(row.customerId, products);
  }

  const sales = salesRows.map((row) => {
    const weeklySalesQuantity = Number(row.weeklySalesQuantity) || 0;
    const currentStock = Number(row.currentStock) || 0;
    const reorderPoint = Number(row.reorderPoint) || 0;
    const targetStock = Math.ceil(weeklySalesQuantity + reorderPoint);
    return {
      productId: row.productId,
      productName: row.productName,
      categoryName: row.categoryName,
      supplierId: row.supplierId === null ? null : Number(row.supplierId),
      supplierName: row.supplierName,
      unit: row.unit,
      weeklySalesQuantity,
      weeklyRevenue: Number(row.weeklyRevenue) || 0,
      currentStock,
      reorderPoint,
      targetStock,
      suggestedQuantity: Math.max(0, targetStock - currentStock),
    };
  });

  const customers = customerRows.map((row) => ({
    customerId: row.customerId,
    fullName: row.fullName,
    phone: row.phone,
    carPlate: row.carPlate,
    orderCount: Number(row.orderCount) || 0,
    totalSpent: Number(row.totalSpent) || 0,
    lastPurchaseAt: isoDate(row.lastPurchaseAt),
    daysSinceLastPurchase: Number(row.daysSinceLastPurchase) || 0,
    products: (productByCustomer.get(row.customerId) ?? []).map((product) => ({
      productId: product.productId,
      productName: product.productName,
      unit: product.unit,
      quantityPurchased: Number(product.quantityPurchased) || 0,
      lastPurchasedAt: isoDate(product.lastPurchasedAt),
    })),
  }));

  const generatedAt = new Date();
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    await connection.execute(`
      DELETE FROM sales_purchase_recommendations
      WHERE sales_window_start = ? AND sales_window_end = ?
    `, [salesWindow.salesWindowStart, salesWindow.salesWindowEnd]);
    for (const recommendation of sales) {
      await connection.execute(`
        INSERT INTO sales_purchase_recommendations (
          product_id, sales_window_start, sales_window_end,
          sales_quantity_base, sales_revenue, stock_quantity_base,
          reorder_point_base, target_stock_base, suggested_quantity_base, generated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, [
        recommendation.productId,
        salesWindow.salesWindowStart,
        salesWindow.salesWindowEnd,
        recommendation.weeklySalesQuantity,
        recommendation.weeklyRevenue,
        recommendation.currentStock,
        recommendation.reorderPoint,
        recommendation.targetStock,
        recommendation.suggestedQuantity,
        generatedAt,
      ]);
    }

    await connection.execute(
      "DELETE FROM inactive_customer_recommendations WHERE inactivity_days = ?",
      [inactivityDays],
    );
    for (const recommendation of customers) {
      if (!recommendation.lastPurchaseAt) continue;
      await connection.execute(`
        INSERT INTO inactive_customer_recommendations (
          customer_id, inactivity_days, order_count, total_spent,
          last_purchase_at, days_since_last_purchase, generated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `, [
        recommendation.customerId,
        inactivityDays,
        recommendation.orderCount,
        recommendation.totalSpent,
        new Date(recommendation.lastPurchaseAt),
        recommendation.daysSinceLastPurchase,
        generatedAt,
      ]);
    }
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }

  response.json({
    success: true,
    data: {
      generatedAt: generatedAt.toISOString(),
      salesWindowDays: 7,
      salesWindowStart: salesWindow.salesWindowStart,
      salesWindowEnd: salesWindow.salesWindowEnd,
      salesWindowType: "PREVIOUS_CALENDAR_WEEK",
      inactivityDays,
      sales,
      customers,
    },
  });
}));
