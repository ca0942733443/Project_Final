import "dotenv/config";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import mysql from "mysql2/promise";
import { app } from "../app";
import { env } from "../config/env";
import { pool } from "../db/pool";

let apiBase = "";
const marker = Date.now().toString(36);
const categoryName = `__route_test_category_${marker}`;
const supplierName = `__route_test_supplier_${marker}`;
const sku = `ROUTE-${marker}`.toUpperCase();
const barcode = `ROUTE-BAR-${marker}`.toUpperCase();
const phone = `09${String(Date.now()).slice(-8)}`;
const employeeEmail = `route-test-${marker}@example.com`;
const inventoryOrderNote = `route-test-order-${marker}`;
const receiptNo = `GR-TEST-${marker}`.toUpperCase();
const lotNo = `LOT-TEST-${marker}`.toUpperCase();
const localNow = new Date(Date.now() - new Date().getTimezoneOffset() * 60_000);
const receivedAt = localNow.toISOString().slice(0, 16);
const expiryDate = new Date(localNow.getTime() + 30 * 86_400_000).toISOString().slice(0, 10);

type ApiEnvelope<T> = { success: boolean; data: T };

async function api<T>(path: string, token?: string, init?: RequestInit) {
  const headers = new Headers(init?.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (init?.body) headers.set("Content-Type", "application/json");
  const response = await fetch(`${apiBase}${path}`, { ...init, headers });
  const text = await response.text();
  const payload = text ? JSON.parse(text) as ApiEnvelope<T> & { error?: string } : null;
  if (!response.ok) throw new Error(`${init?.method ?? "GET"} ${path} -> ${response.status}: ${payload?.error ?? text}`);
  return payload?.data as T;
}

async function cleanup(connection: mysql.Connection) {
  await connection.query("DELETE FROM purchase_orders WHERE note = ?", [inventoryOrderNote]);
  const [productRows] = await connection.query<Array<mysql.RowDataPacket & { id: number }>>(
    "SELECT product_id AS id FROM products WHERE sku = ?",
    [sku],
  );
  const productId = productRows[0]?.id;
  if (productId) {
    const [saleRows] = await connection.query<Array<mysql.RowDataPacket & { id: number }>>(`
      SELECT DISTINCT si.sale_id AS id
      FROM sale_items si
      INNER JOIN product_units pu ON pu.product_unit_id = si.product_unit_id
      WHERE pu.product_id = ?
    `, [productId]);
    const saleIds = saleRows.map((row) => row.id);
    const [receiptRows] = await connection.query<Array<mysql.RowDataPacket & { id: number }>>(
      "SELECT DISTINCT receipt_id AS id FROM goods_receipt_items WHERE product_id = ?",
      [productId],
    );
    const receiptIds = receiptRows.map((row) => row.id);

    await connection.query(`
      DELETE sm FROM stock_movements sm
      INNER JOIN product_batches pb ON pb.batch_id = sm.batch_id
      WHERE pb.product_id = ?
    `, [productId]);
    if (saleIds.length) {
      await connection.query(`
        DELETE ct FROM cash_transactions ct
        INNER JOIN sale_payments sp ON sp.sale_payment_id = ct.sale_payment_id
        WHERE sp.sale_id IN (?)
      `, [saleIds]);
      await connection.query("DELETE FROM credit_invoices WHERE sale_id IN (?)", [saleIds]);
      await connection.query("DELETE FROM sale_payments WHERE sale_id IN (?)", [saleIds]);
      await connection.query("DELETE FROM sale_items WHERE sale_id IN (?)", [saleIds]);
      await connection.query("DELETE FROM sales WHERE sale_id IN (?)", [saleIds]);
    }
    await connection.query("DELETE FROM product_batches WHERE product_id = ?", [productId]);
    await connection.query("DELETE FROM goods_receipt_items WHERE product_id = ?", [productId]);
    if (receiptIds.length) await connection.query("DELETE FROM goods_receipts WHERE receipt_id IN (?)", [receiptIds]);
    await connection.query("DELETE FROM product_units WHERE product_id = ?", [productId]);
    await connection.query("DELETE FROM products WHERE product_id = ?", [productId]);
  }

  await connection.query("DELETE FROM customers WHERE phone = ?", [phone]);
  await connection.query("DELETE FROM users WHERE username = ?", [employeeEmail]);
  await connection.query(`
    DELETE sc FROM sub_categories sc
    INNER JOIN categories c ON c.category_id = sc.category_id
    WHERE c.category_name = ?
  `, [categoryName]);
  await connection.query("DELETE FROM categories WHERE category_name = ?", [categoryName]);
  await connection.query(`
    DELETE FROM suppliers
    WHERE supplier_name IN (?, ?)
      AND NOT EXISTS (SELECT 1 FROM goods_receipts WHERE goods_receipts.supplier_id = suppliers.supplier_id)
  `, ["ผู้จำหน่ายทั่วไป", supplierName]);
  await connection.query(`
    DELETE FROM cash_categories
    WHERE category_name = ?
      AND NOT EXISTS (
        SELECT 1 FROM cash_transactions
        WHERE cash_transactions.cash_category_id = cash_categories.cash_category_id
      )
  `, ["รายได้จากการขาย"]);
  await connection.query(`
    DELETE FROM roles
    WHERE role_name IN ('cashier', 'stock')
      AND NOT EXISTS (SELECT 1 FROM users WHERE users.role_id = roles.role_id)
  `);
}

async function run() {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address() as AddressInfo;
  apiBase = `http://127.0.0.1:${address.port}/api`;
  let connection: mysql.Connection | undefined;

  try {
    connection = await mysql.createConnection({
      host: env.database.host,
      port: env.database.port,
      user: env.database.user,
      password: env.database.password,
      database: env.database.name,
      decimalNumbers: true,
      charset: "utf8mb4",
    });
    await cleanup(connection);
    const [category] = await connection.execute<mysql.ResultSetHeader>(
      "INSERT INTO categories (category_name) VALUES (?)",
      [categoryName],
    );
    const login = await api<{ token: string }>("/auth/login", undefined, {
      method: "POST",
      body: JSON.stringify({ email: "captain@gmail.com", password: "captain123" }),
    });
    const token = login.token;
    const subCategory = await api<{ id: number }>(`/categories/${category.insertId}/subcategories`, token, {
      method: "POST",
      body: JSON.stringify({ name: `__route_test_subcategory_${marker}` }),
    });
    const customerOptions = await api<{ carTypes: Array<{ id: number }> }>("/customers/options", token);
    if (!Array.isArray(customerOptions.carTypes)) throw new Error("Customer options response is invalid");

    const supplier = await api<{ id: number; lineId: string | null; productsSupplied: string | null }>("/suppliers", token, {
      method: "POST",
      body: JSON.stringify({
        name: supplierName,
        phone: "089-000-0000",
        lineId: "@route-test",
        productsSupplied: "สินค้า route test",
        address: "Route test address",
      }),
    });
    if (supplier.lineId !== "@route-test" || supplier.productsSupplied !== "สินค้า route test") {
      throw new Error("Supplier create did not return LINE ID or products supplied");
    }
    const supplierRows = await api<Array<{ id: number }>>(`/suppliers?search=${encodeURIComponent("สินค้า route test")}`, token);
    if (!supplierRows.some((row) => row.id === supplier.id)) throw new Error("Supplier was not returned by search");
    await api(`/suppliers/${supplier.id}`, token, {
      method: "PUT",
      body: JSON.stringify({
        name: supplierName,
        phone: "089-000-0000",
        lineId: "@route-test-updated",
        productsSupplied: "สินค้า route test ที่แก้ไข",
        address: "Route test address",
      }),
    });
    const supplierDetail = await api<{ lineId: string | null; productsSupplied: string | null }>(`/suppliers/${supplier.id}`, token);
    if (supplierDetail.lineId !== "@route-test-updated" || supplierDetail.productsSupplied !== "สินค้า route test ที่แก้ไข") {
      throw new Error("Supplier update did not persist LINE ID or products supplied");
    }

    const employee = await api<{ id: number }>("/employees", token, {
      method: "POST",
      body: JSON.stringify({
        email: employeeEmail,
        password: "RouteTest123!",
        fullName: "Route Test Employee",
        role: "cashier",
      }),
    });
    await api(`/employees/${employee.id}`, token, {
      method: "PATCH",
      body: JSON.stringify({ fullName: "Route Test Updated", role: "stock" }),
    });
    await api(`/employees/${employee.id}`, token, { method: "DELETE" });

    const customer = await api<{ id: number }>("/customers", token, {
      method: "POST",
      body: JSON.stringify({
        fullName: "Route Test Customer",
        phone,
        carPlate: "กก-1234",
        location: "หน้าร้าน",
        ...(customerOptions.carTypes[0] ? { carTypeId: customerOptions.carTypes[0].id } : {}),
        creditLimit: 1000,
      }),
    });
    await api(`/customers/${customer.id}`, token, {
      method: "PATCH",
      body: JSON.stringify({ fullName: "Route Test Customer Updated", carPlate: "กก-5678", location: "จุดรับสินค้า", creditLimit: 1200 }),
    });
    for (const query of ["Route Test Customer Updated", phone, "กก-5678"]) {
      const matchingCustomers = await api<Array<{ id: number }>>(`/customers?search=${encodeURIComponent(query)}`, token);
      if (!matchingCustomers.some((row) => row.id === customer.id)) {
        throw new Error(`Customer search did not find the test customer by: ${query}`);
      }
    }

    const product = await api<{ id: number }>("/products", token, {
      method: "POST",
      body: JSON.stringify({
        sku,
        name: "Route Test Product",
        categoryId: category.insertId,
        subCategoryId: subCategory.id,
        supplierId: supplier.id,
        barcode,
        description: "Route test product description",
        costPrice: 35,
        price: 50,
        unit: "ชิ้น",
        stockQuantity: 20,
        lowStockThreshold: 5,
      }),
    });
    const createdProduct = await api<{ barcode: string | null; description: string | null; costPrice: number; subCategoryId: number | null }>(`/products/${product.id}`, token);
    if (
      createdProduct.barcode !== barcode
      || createdProduct.description !== "Route test product description"
      || createdProduct.costPrice !== 35
      || createdProduct.subCategoryId !== subCategory.id
    ) {
      throw new Error("Product create did not persist barcode, description, cost price, or subcategory");
    }
    await api(`/products/${product.id}`, token, {
      method: "PATCH",
      body: JSON.stringify({
        name: "Route Test Product Updated",
        barcode: `${barcode}-UPDATED`,
        description: "Route test product description updated",
        costPrice: 40,
        price: 55,
        stockQuantity: 18,
      }),
    });
    const updatedProduct = await api<{ barcode: string | null; description: string | null; costPrice: number }>(`/products/${product.id}`, token);
    if (updatedProduct.barcode !== `${barcode}-UPDATED` || updatedProduct.description !== "Route test product description updated" || updatedProduct.costPrice !== 40) {
      throw new Error("Product update did not persist barcode, description, or cost price");
    }
    await api("/inventory/movements", token, {
      method: "POST",
      body: JSON.stringify({ productId: product.id, movementType: "purchase", quantity: 2, supplierId: supplier.id, unitCost: 40, note: marker }),
    });

    const inventoryOrder = await api<{ id: number }>("/inventory-orders", token, {
      method: "POST",
      body: JSON.stringify({ note: inventoryOrderNote, items: [{ productId: product.id, quantity: 4 }] }),
    });
    const inventoryOrderList = await api<{ items: Array<{ id: number }> }>(`/inventory-orders?search=${encodeURIComponent(inventoryOrderNote)}`, token);
    if (!inventoryOrderList.items.some((order) => order.id === inventoryOrder.id)) throw new Error("Inventory order was not returned by search");
    const inventoryOrderDetail = await api<{ items: Array<{ id: number; productId: number; currentStock: number }> }>(`/inventory-orders/${inventoryOrder.id}`, token);
    const inventoryOrderItem = inventoryOrderDetail.items.find((item) => item.productId === product.id);
    if (!inventoryOrderItem) throw new Error("Inventory order detail is missing its product");
    await api(`/inventory-orders/${inventoryOrder.id}`, token, { method: "PATCH", body: JSON.stringify({ status: "PENDING_APPROVAL" }) });
    await api(`/inventory-orders/${inventoryOrder.id}`, token, { method: "PATCH", body: JSON.stringify({ status: "APPROVED" }) });
    const receivedOrder = await api<{ status: string; receiptNo: string; totalQuantity: number }>(`/inventory-orders/${inventoryOrder.id}/receive`, token, {
      method: "POST",
      body: JSON.stringify({
        receiptNo,
        receivedAt,
        items: [{ itemId: inventoryOrderItem.id, quantity: 4, unitCost: 42, sellingPrice: 65, lotNo, expiryDate }],
      }),
    });
    if (receivedOrder.status !== "RECEIVED" || receivedOrder.receiptNo !== receiptNo || receivedOrder.totalQuantity !== 4) {
      throw new Error("Inventory order receipt did not return the expected result");
    }
    const receivedOrderDetail = await api<{
      status: string;
      receiptNo: string | null;
      items: Array<{
        productId: number;
        currentStock: number;
        receivedQuantity: number | null;
        receivedUnitCost: number | null;
        sellingPrice: number;
        lotNo: string | null;
        expiryDate: string | null;
      }>;
    }>(`/inventory-orders/${inventoryOrder.id}`, token);
    const receivedOrderItem = receivedOrderDetail.items.find((item) => item.productId === product.id);
    if (
      receivedOrderDetail.status !== "RECEIVED"
      || receivedOrderDetail.receiptNo !== receivedOrder.receiptNo
      || !receivedOrderItem
      || receivedOrderItem.receivedQuantity !== 4
      || receivedOrderItem.receivedUnitCost !== 42
      || receivedOrderItem.sellingPrice !== 65
      || receivedOrderItem.lotNo !== lotNo
      || receivedOrderItem.expiryDate !== expiryDate
      || receivedOrderItem.currentStock !== inventoryOrderItem.currentStock + 4
    ) {
      throw new Error("PO receipt did not persist its receipt, cost, selling price, quantity, or stock movement");
    }
    let duplicateReceiptRejected = false;
    try {
      await api(`/inventory-orders/${inventoryOrder.id}/receive`, token, {
        method: "POST",
        body: JSON.stringify({
          receiptNo,
          receivedAt,
          items: [{ itemId: inventoryOrderItem.id, quantity: 4, unitCost: 42, sellingPrice: 65, lotNo, expiryDate }],
        }),
      });
    } catch (receiptError) {
      if (receiptError instanceof Error && receiptError.message.includes("รับสินค้าเข้าสต็อกแล้ว")) duplicateReceiptRejected = true;
    }
    if (!duplicateReceiptRejected) throw new Error("Duplicate PO receipt was not rejected");

    const cashSale = await api<{ orderNumber: string; total: number; amountReceived: number; changeAmount: number; paymentMethod: "cash" | "qr" }>("/orders", token, {
      method: "POST",
      body: JSON.stringify({ paymentMethod: "cash", amountReceived: 200, customerId: customer.id, items: [{ productId: product.id, quantity: 2 }] }),
    });
    if (cashSale.paymentMethod !== "cash" || cashSale.amountReceived < cashSale.total || cashSale.changeAmount <= 0) {
      throw new Error("Cash payment did not complete with the expected amount and change");
    }

    const qrSale = await api<{ orderNumber: string; total: number; amountReceived: number; changeAmount: number; paymentMethod: "cash" | "qr" }>("/orders", token, {
      method: "POST",
      body: JSON.stringify({ paymentMethod: "qr", customerId: customer.id, items: [{ productId: product.id, quantity: 1 }] }),
    });
    if (qrSale.paymentMethod !== "qr" || qrSale.amountReceived !== qrSale.total || qrSale.changeAmount !== 0) {
      throw new Error("QR payment did not complete with the expected amount");
    }

    type OrderDetail = {
      orderNumber: string;
      total: number;
      items: Array<{ productId: number }>;
      payments: Array<{ method: "cash" | "qr"; amountReceived: number; amountPaid: number; changeAmount: number }>;
    };
    const cashDetail = await api<OrderDetail>(`/orders/${cashSale.orderNumber}`, token);
    const qrDetail = await api<OrderDetail>(`/orders/${qrSale.orderNumber}`, token);
    if (cashDetail.payments[0]?.method !== "cash" || cashDetail.payments[0]?.changeAmount <= 0) throw new Error("Cash receipt payment detail is incorrect");
    if (qrDetail.payments[0]?.method !== "qr" || qrDetail.payments[0]?.amountPaid !== qrSale.total) throw new Error("QR receipt payment detail is incorrect");
    if (cashDetail.items[0]?.productId !== product.id || qrDetail.items[0]?.productId !== product.id) throw new Error("Receipt item detail is incorrect");

    const cashOrders = await api<{ items: Array<{ orderNumber: string }> }>("/orders?paymentMethod=cash", token);
    const qrOrders = await api<{ items: Array<{ orderNumber: string }> }>("/orders?paymentMethod=qr", token);
    const creditOrders = await api<{ items: Array<{ orderNumber: string }> }>("/orders?paymentMethod=credit", token);
    if (!cashOrders.items.some((order) => order.orderNumber === cashSale.orderNumber)) throw new Error("Cash payment filter did not return the completed sale");
    if (!qrOrders.items.some((order) => order.orderNumber === qrSale.orderNumber)) throw new Error("QR payment filter did not return the completed sale");
    if (!Array.isArray(creditOrders.items)) throw new Error("Credit payment filter did not return an order list");

    const dashboard = await api<{ paymentBreakdown: Array<{ method: "cash" | "qr" | "credit"; total: number }> }>("/dashboard?period=day", token);
    for (const method of ["cash", "qr"] as const) {
      if (!dashboard.paymentBreakdown.some((row) => row.method === method && Number(row.total) > 0)) {
        throw new Error(`Dashboard payment breakdown is missing ${method}`);
      }
    }
    await connection.query(
      "UPDATE sales SET sold_at = DATE_SUB(DATE_SUB(CURDATE(), INTERVAL WEEKDAY(CURDATE()) DAY), INTERVAL 7 DAY) WHERE customer_id = ?",
      [customer.id],
    );
    const recommendationData = await api<{
      salesWindowStart: string;
      salesWindowEnd: string;
      salesWindowType: string;
      sales: Array<{ productId: number; weeklySalesQuantity: number }>;
      customers: Array<{
        customerId: number;
        daysSinceLastPurchase: number;
        products: Array<{ productId: number }>;
      }>;
    }>("/recommendations?inactivityDays=3", token);
    if (recommendationData.salesWindowType !== "PREVIOUS_CALENDAR_WEEK") {
      throw new Error("Recommendation sales window is not the previous calendar week");
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(recommendationData.salesWindowStart) || !/^\d{4}-\d{2}-\d{2}$/.test(recommendationData.salesWindowEnd)) {
      throw new Error("Recommendation sales window dates are invalid");
    }
    const recommendedProduct = recommendationData.sales.find((row) => row.productId === product.id);
    if (!recommendedProduct || recommendedProduct.weeklySalesQuantity !== 3) {
      throw new Error("Recommendation did not use the completed previous calendar week sales");
    }
    const inactiveCustomer = recommendationData.customers.find((row) => row.customerId === customer.id);
    if (!inactiveCustomer) throw new Error("Recommendation did not return the inactive test customer");
    if (inactiveCustomer.daysSinceLastPurchase < 3) throw new Error("Inactive customer day calculation is incorrect");
    if (!inactiveCustomer.products.some((row) => row.productId === product.id)) {
      throw new Error("Recommendation did not include the customer's purchased product");
    }
    const [storedSalesRecommendations] = await connection.query<Array<mysql.RowDataPacket & { count: number }>>(`
      SELECT COUNT(*) AS count
      FROM sales_purchase_recommendations
      WHERE product_id = ? AND sales_window_start = ? AND sales_window_end = ?
    `, [product.id, recommendationData.salesWindowStart, recommendationData.salesWindowEnd]);
    if (Number(storedSalesRecommendations[0]?.count ?? 0) !== 1) {
      throw new Error("Sales purchase recommendation was not stored in its dedicated table");
    }
    const [storedInactiveRecommendations] = await connection.query<Array<mysql.RowDataPacket & { count: number }>>(`
      SELECT COUNT(*) AS count
      FROM inactive_customer_recommendations
      WHERE customer_id = ? AND inactivity_days = 3
    `, [customer.id]);
    if (Number(storedInactiveRecommendations[0]?.count ?? 0) !== 1) {
      throw new Error("Inactive customer recommendation was not stored in its dedicated table");
    }
    await api("/inventory", token);
    await api("/inventory/movements", token);
    await api("/customers", token);
    await api("/customers/stats", token);
    await api("/employees", token);
    await api("/employees/stats", token);
    await api("/categories", token);
    await api("/products", token);

    await api(`/customers/${customer.id}`, token, { method: "DELETE" });
    await api(`/products/${product.id}`, token, { method: "DELETE" });
    console.log(JSON.stringify({
      success: true,
      tested: [
        "employees POST/PATCH/DELETE",
        "customers POST/PATCH/DELETE",
        "suppliers GET/POST/PUT/detail",
        "products POST/GET/PATCH/DELETE",
        "inventory GET/POST",
        "inventory-orders GET/POST/PATCH/detail/receive and duplicate-receipt protection",
        "orders cash/qr POST/GET and credit filtering",
        "dashboard/recommendations dedicated sales and inactive-customer tables/categories read routes",
      ],
    }));
  } finally {
    if (connection) {
      await cleanup(connection);
      await connection.end();
    }
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
    await pool.end();
  }
}

run().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
