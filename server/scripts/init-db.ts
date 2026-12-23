import "dotenv/config";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import mysql, { RowDataPacket } from "mysql2/promise";
import { env } from "../config/env";

async function tableExists(connection: mysql.Connection, tableName: string) {
  const [rows] = await connection.query<Array<RowDataPacket & { count: number }>>(`
    SELECT COUNT(*) AS count
    FROM information_schema.tables
    WHERE table_schema = DATABASE() AND table_name = ?
  `, [tableName]);
  return Number(rows[0]?.count ?? 0) > 0;
}

async function columnExists(connection: mysql.Connection, tableName: string, columnName: string) {
  const [rows] = await connection.query<Array<RowDataPacket & { count: number }>>(`
    SELECT COUNT(*) AS count
    FROM information_schema.columns
    WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?
  `, [tableName, columnName]);
  return Number(rows[0]?.count ?? 0) > 0;
}

async function constraintExists(connection: mysql.Connection, tableName: string, constraintName: string) {
  const [rows] = await connection.query<Array<RowDataPacket & { count: number }>>(`
    SELECT COUNT(*) AS count
    FROM information_schema.table_constraints
    WHERE table_schema = DATABASE() AND table_name = ? AND constraint_name = ?
  `, [tableName, constraintName]);
  return Number(rows[0]?.count ?? 0) > 0;
}

async function indexExists(connection: mysql.Connection, tableName: string, indexName: string) {
  const [rows] = await connection.query<Array<RowDataPacket & { count: number }>>(`
    SELECT COUNT(*) AS count
    FROM information_schema.statistics
    WHERE table_schema = DATABASE() AND table_name = ? AND index_name = ?
  `, [tableName, indexName]);
  return Number(rows[0]?.count ?? 0) > 0;
}

async function foreignKeysForColumn(connection: mysql.Connection, tableName: string, columnName: string) {
  const [rows] = await connection.query<Array<RowDataPacket & { constraintName: string }>>(`
    SELECT DISTINCT CONSTRAINT_NAME AS constraintName
    FROM information_schema.key_column_usage
    WHERE table_schema = DATABASE()
      AND table_name = ?
      AND column_name = ?
      AND referenced_table_name IS NOT NULL
  `, [tableName, columnName]);
  return rows.map((row) => row.constraintName);
}

async function initializeDatabase() {
  if (!/^[a-zA-Z0-9_]+$/.test(env.database.name)) {
    throw new Error("DB_NAME ใช้ได้เฉพาะตัวอักษร ตัวเลข และ underscore");
  }

  // The API uses the normalized schema exported from MySQL Workbench.
  // database/schema.sql is an older, incompatible schema kept for reference.
  const schema = await readFile(resolve(process.cwd(), "database/pro.corrected.sql"), "utf8");
  const lineChatSchema = await readFile(resolve(process.cwd(), "database/line-chat.sql"), "utf8");
  const connection = await mysql.createConnection({
    host: env.database.host,
    port: env.database.port,
    user: env.database.user,
    password: env.database.password,
    multipleStatements: true,
    charset: "utf8mb4",
  });

  try {
    await connection.query(`CREATE DATABASE IF NOT EXISTS \`${env.database.name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    await connection.query(`USE \`${env.database.name}\``);
    await connection.query(schema);
    await connection.query(lineChatSchema);
    if (!(await columnExists(connection, "chat_messages", "delivery_status"))) {
      await connection.query("ALTER TABLE chat_messages ADD COLUMN delivery_status ENUM('PENDING', 'SENT', 'FAILED') NOT NULL DEFAULT 'PENDING' AFTER payload");
    }
    if (!(await columnExists(connection, "chat_messages", "delivery_error"))) {
      await connection.query("ALTER TABLE chat_messages ADD COLUMN delivery_error VARCHAR(500) NULL AFTER delivery_status");
    }
    if (!(await columnExists(connection, "chat_messages", "line_sent_at"))) {
      await connection.query("ALTER TABLE chat_messages ADD COLUMN line_sent_at DATETIME NULL AFTER delivery_error");
    }
    if (!(await indexExists(connection, "chat_messages", "uq_chat_messages_line_message"))) {
      await connection.query("ALTER TABLE chat_messages ADD UNIQUE INDEX uq_chat_messages_line_message (line_message_id)");
    }

    if (!(await columnExists(connection, "product_batches", "selling_price"))) {
      await connection.query("ALTER TABLE product_batches ADD COLUMN selling_price DECIMAL(12,2) NOT NULL DEFAULT 0 AFTER quantity_remaining_base");
      await connection.query(`
        UPDATE product_batches pb
        INNER JOIN goods_receipt_items gri ON gri.receipt_item_id = pb.receipt_item_id
        INNER JOIN products p ON p.product_id = pb.product_id
        LEFT JOIN product_units pu ON pu.product_unit_id = (
          SELECT pu2.product_unit_id FROM product_units pu2
          WHERE pu2.product_id = p.product_id AND pu2.is_active = 1
          ORDER BY pu2.is_default DESC, pu2.product_unit_id ASC LIMIT 1
        )
        SET pb.selling_price = COALESCE(pu.selling_price, 0)
      `);
    }
    if (await indexExists(connection, "product_batches", "uq_product_batch")) {
      await connection.query("ALTER TABLE product_batches DROP INDEX uq_product_batch");
    }
    if (!(await indexExists(connection, "product_batches", "idx_product_batch_lot"))) {
      await connection.query("ALTER TABLE product_batches ADD INDEX idx_product_batch_lot (product_id, lot_no)");
    }

    // The app stores subcategories in their own table. Remove the unused
    // self-referencing column only when it contains no hierarchy data.
    if (await columnExists(connection, "categories", "parent_id")) {
      const [parentRows] = await connection.query<Array<RowDataPacket & { count: number }>>(
        "SELECT COUNT(*) AS count FROM categories WHERE parent_id IS NOT NULL",
      );
      if (Number(parentRows[0]?.count ?? 0) > 0) {
        throw new Error("categories.parent_id still contains data; migrate those rows into sub_categories before initializing the database");
      }
      for (const constraintName of await foreignKeysForColumn(connection, "categories", "parent_id")) {
        const safeConstraintName = constraintName.replace(/`/g, "``");
        await connection.query(`ALTER TABLE categories DROP FOREIGN KEY \`${safeConstraintName}\``);
      }
      await connection.query("ALTER TABLE categories DROP COLUMN parent_id");
    }
    if (!(await columnExists(connection, "categories", "is_active"))) {
      await connection.query("ALTER TABLE categories ADD COLUMN is_active TINYINT NOT NULL DEFAULT TRUE");
    }
    if (!(await columnExists(connection, "sub_categories", "is_active"))) {
      await connection.query("ALTER TABLE sub_categories ADD COLUMN is_active TINYINT NOT NULL DEFAULT TRUE");
    }
    if (!(await columnExists(connection, "suppliers", "line_id"))) {
      await connection.query("ALTER TABLE suppliers ADD COLUMN line_id VARCHAR(100) NULL AFTER phone");
    }
    if (!(await columnExists(connection, "suppliers", "products_supplied"))) {
      await connection.query("ALTER TABLE suppliers ADD COLUMN products_supplied TEXT NULL AFTER line_id");
    }
    if (!(await columnExists(connection, "supplier_order_schedules", "recurrence_type"))) {
      await connection.query("ALTER TABLE supplier_order_schedules ADD COLUMN recurrence_type ENUM('ONCE', 'WEEKLY', 'INTERVAL') NOT NULL DEFAULT 'ONCE' AFTER order_date");
    }
    if (!(await columnExists(connection, "supplier_order_schedules", "recurrence_weekday"))) {
      await connection.query("ALTER TABLE supplier_order_schedules ADD COLUMN recurrence_weekday TINYINT UNSIGNED NULL AFTER recurrence_type");
    }
    if (!(await columnExists(connection, "supplier_order_schedules", "recurrence_weekdays"))) {
      await connection.query("ALTER TABLE supplier_order_schedules ADD COLUMN recurrence_weekdays VARCHAR(20) NULL AFTER recurrence_weekday");
    }
    if (!(await columnExists(connection, "supplier_order_schedules", "recurrence_interval_days"))) {
      await connection.query("ALTER TABLE supplier_order_schedules ADD COLUMN recurrence_interval_days SMALLINT UNSIGNED NULL AFTER recurrence_weekdays");
    }
    if (!(await columnExists(connection, "supplier_order_schedules", "end_date"))) {
      await connection.query("ALTER TABLE supplier_order_schedules ADD COLUMN end_date DATE NULL AFTER recurrence_interval_days");
    }
    if (!(await columnExists(connection, "products", "supplier_id"))) {
      await connection.query("ALTER TABLE products ADD COLUMN supplier_id INT UNSIGNED NULL AFTER category_id");
    }
    if (!(await columnExists(connection, "products", "sub_category_id"))) {
      await connection.query("ALTER TABLE products ADD COLUMN sub_category_id INT UNSIGNED NULL AFTER category_id");
    }
    if (!(await indexExists(connection, "products", "idx_products_sub_category"))) {
      await connection.query("ALTER TABLE products ADD INDEX idx_products_sub_category (sub_category_id)");
    }
    if (!(await constraintExists(connection, "products", "fk_products_sub_category"))) {
      await connection.query(`
        UPDATE products p
        LEFT JOIN sub_categories sc ON sc.sub_category_id = p.sub_category_id
        SET p.sub_category_id = NULL
        WHERE p.sub_category_id IS NOT NULL AND sc.sub_category_id IS NULL
      `);
      await connection.query(`
        ALTER TABLE products
        ADD CONSTRAINT fk_products_sub_category
        FOREIGN KEY (sub_category_id) REFERENCES sub_categories (sub_category_id)
        ON DELETE SET NULL ON UPDATE CASCADE
      `);
    }
    await connection.query("DROP TABLE IF EXISTS schema_migration_product_subcategory_orphans");
    if (!(await columnExists(connection, "products", "description"))) {
      await connection.query("ALTER TABLE products ADD COLUMN description TEXT NULL AFTER product_name");
    }
    if (!(await columnExists(connection, "products", "package_size"))) {
      await connection.query("ALTER TABLE products ADD COLUMN package_size VARCHAR(100) NULL AFTER product_name");
    }
    if (!(await columnExists(connection, "products", "cost_price"))) {
      await connection.query("ALTER TABLE products ADD COLUMN cost_price DECIMAL(12,2) NOT NULL DEFAULT 0 AFTER description");
    }
    if (!(await columnExists(connection, "products", "image_url"))) {
      await connection.query("ALTER TABLE products ADD COLUMN image_url VARCHAR(500) NULL AFTER reorder_point");
    }
    if (!(await columnExists(connection, "products", "image_public_id"))) {
      await connection.query("ALTER TABLE products ADD COLUMN image_public_id VARCHAR(255) NULL AFTER image_url");
    }
    // Customers now follow the latest Workbench schema: car_plate and a required
    // text location. Legacy customer columns are not added back automatically.
    if (await columnExists(connection, "customers", "car_type_car_type_id")) {
      await connection.query("ALTER TABLE customers MODIFY COLUMN car_type_car_type_id INT NULL");
    }
    if (!(await constraintExists(connection, "products", "fk_products_supplier"))) {
      await connection.query(`
        ALTER TABLE products
        ADD CONSTRAINT fk_products_supplier
        FOREIGN KEY (supplier_id) REFERENCES suppliers (supplier_id)
        ON DELETE SET NULL ON UPDATE CASCADE
      `);
    }
    // Migrate legacy purchase orders without deleting the old tables. Runtime
    // reads and writes now use purchase_orders and purchase_order_items only.
    if (await tableExists(connection, "order_recommendations")) {
      await connection.query(`
        ALTER TABLE order_recommendations
        MODIFY COLUMN status ENUM('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'RECEIVED') NOT NULL DEFAULT 'DRAFT'
      `);
      if (!(await columnExists(connection, "order_recommendations", "goods_receipt_id"))) {
        await connection.query("ALTER TABLE order_recommendations ADD COLUMN goods_receipt_id INT UNSIGNED NULL AFTER note");
      }
      await connection.query(`
        INSERT IGNORE INTO purchase_orders (
          purchase_order_id, created_by, purchase_order_date, status, note, goods_receipt_id
        )
        SELECT recommendation_id, created_by, recommendation_date, status, note, goods_receipt_id
        FROM order_recommendations
      `);
    }
    if (await tableExists(connection, "order_recommendation_items")) {
      await connection.query(`
        INSERT IGNORE INTO purchase_order_items (
          purchase_order_item_id, purchase_order_id, product_id, ordered_quantity_base,
          approved_quantity_base, historical_sales_qty_base
        )
        SELECT recommendation_item_id, recommendation_id, product_id, suggested_quantity_base,
          approved_quantity_base, historical_sales_qty_base
        FROM order_recommendation_items
      `);
    }
    for (const roleName of ["owner", "cashier", "stock"]) {
      await connection.query(
        "INSERT INTO roles (role_name) VALUES (?) ON DUPLICATE KEY UPDATE role_name = VALUES(role_name)",
        [roleName],
      );
    }
    const [ownerRoles] = await connection.query<Array<RowDataPacket & { role_id: number }>>(
      "SELECT role_id FROM roles WHERE role_name = 'owner' LIMIT 1",
    );
    const ownerRoleId = ownerRoles[0]?.role_id;
    if (!ownerRoleId) throw new Error("ไม่พบ role owner หลังสร้าง schema");

    await connection.query(`
      INSERT INTO users (role_id, full_name, username, password_hash, status)
      VALUES (?, 'กัปตันอูด้ง', 'captain@gmail.com', 'scrypt:captain-gai-sod:da6ae01ee6a2fd50283b67c264b4f8f91e42826edf2ed351efe189ee159fdaa9af7b8af5bfa0ad46d3d90f6ec137088985a9fe31f6d04f47989b08ff7354c365', 'ACTIVE')
      ON DUPLICATE KEY UPDATE role_id = VALUES(role_id), full_name = VALUES(full_name), status = 'ACTIVE'
    `, [ownerRoleId]);
    await connection.query(`
      INSERT INTO categories (category_name) VALUES ('วัตถุดิบ'), ('เครื่องปรุง'), ('บรรจุภัณฑ์')
      ON DUPLICATE KEY UPDATE category_name = VALUES(category_name)
    `);
    console.log(`Database ${env.database.name} is ready (Workbench schema + default roles/categories)`);
  } finally {
    await connection.end();
  }
}

initializeDatabase().catch((error) => {
  console.error("Database initialization failed", error);
  process.exit(1);
});
