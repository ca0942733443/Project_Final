"use client";

import { Check, Download, PackagePlus, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import AdminShell from "../_components/AdminShell";
import { PageTitle } from "../_components/PageElements";
import TableActionMenu from "../_components/TableActionMenu";
import { apiFetch, errorMessage } from "../_lib/api";

type SalesRecommendation = {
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
  targetStock: number;
  suggestedQuantity: number;
};

type CustomerProduct = {
  productId: number;
  productName: string;
  unit: string;
  quantityPurchased: number;
  lastPurchasedAt: string | null;
};

type CustomerRecommendation = {
  customerId: number;
  fullName: string;
  phone: string | null;
  carPlate: string | null;
  orderCount: number;
  totalSpent: number;
  lastPurchaseAt: string | null;
  daysSinceLastPurchase: number;
  products: CustomerProduct[];
};

type RecommendationData = {
  generatedAt: string;
  salesWindowDays: number;
  salesWindowStart: string;
  salesWindowEnd: string;
  salesWindowType: "PREVIOUS_CALENDAR_WEEK";
  inactivityDays: number;
  sales: SalesRecommendation[];
  customers: CustomerRecommendation[];
};

type HeldOrderQuantities = Record<number, number>;

const recommendationOrderDraftKey = "recommendation-order-draft";

function numberText(value: number) {
  return Number(value ?? 0).toLocaleString("th-TH", { maximumFractionDigits: 3 });
}

function money(value: number) {
  return Number(value ?? 0).toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function dateText(value: string | null) {
  return value
    ? new Date(value).toLocaleDateString("th-TH", { day: "numeric", month: "short", year: "numeric" })
    : "–";
}

function customerProductText(products: CustomerProduct[]) {
  return products.map((product) => `${product.productName} (${numberText(product.quantityPurchased)} ${product.unit})`).join(" | ");
}

export default function RecommendationsScreen() {
  const [tab, setTab] = useState<"sales" | "customers">("sales");
  const [inactivityDays, setInactivityDays] = useState(3);
  const [recommendations, setRecommendations] = useState<RecommendationData | null>(null);
  const [heldOrderQuantities, setHeldOrderQuantities] = useState<HeldOrderQuantities>({});
  const [draftLoaded, setDraftLoaded] = useState(false);
  const [preparedCustomerIds, setPreparedCustomerIds] = useState<number[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const loadRecommendations = async () => {
    setLoading(true);
    setError("");
    try {
      const data = await apiFetch<RecommendationData>(`/recommendations?inactivityDays=${inactivityDays}`);
      setRecommendations(data);
    } catch (loadError) {
      setError(errorMessage(loadError));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void loadRecommendations(); }, [inactivityDays]);

  useEffect(() => {
    try {
      const savedDraft = window.sessionStorage.getItem(recommendationOrderDraftKey);
      if (savedDraft) {
        const parsedDraft = JSON.parse(savedDraft) as Record<string, unknown>;
        const validDraft: HeldOrderQuantities = {};
        Object.entries(parsedDraft).forEach(([productIdText, quantityValue]) => {
          const productId = Number(productIdText);
          const quantity = Number(quantityValue);
          if (Number.isInteger(productId) && productId > 0 && quantity > 0) validDraft[productId] = quantity;
        });
        setHeldOrderQuantities(validDraft);
      }
    } catch {
      window.sessionStorage.removeItem(recommendationOrderDraftKey);
    } finally {
      setDraftLoaded(true);
    }
  }, []);

  useEffect(() => {
    if (!draftLoaded) return;
    if (Object.keys(heldOrderQuantities).length > 0) {
      window.sessionStorage.setItem(recommendationOrderDraftKey, JSON.stringify(heldOrderQuantities));
    } else {
      window.sessionStorage.removeItem(recommendationOrderDraftKey);
    }
  }, [draftLoaded, heldOrderQuantities]);

  const sales = recommendations?.sales ?? [];
  const customers = recommendations?.customers ?? [];
  const salesWindowText = recommendations
    ? `${dateText(recommendations.salesWindowStart)} – ${dateText(recommendations.salesWindowEnd)}`
    : "กำลังโหลด";
  const heldOrderItems = Object.entries(heldOrderQuantities)
    .map(([productId, quantity]) => ({ productId: Number(productId), quantity: Number(quantity) }))
    .filter((item) => Number.isInteger(item.productId) && item.productId > 0 && item.quantity > 0);
  const heldOrderTotalQuantity = heldOrderItems.reduce((total, item) => total + item.quantity, 0);
  const heldSupplierGroups = Array.from(heldOrderItems.reduce((groups, item) => {
    const product = sales.find((sale) => sale.productId === item.productId);
    const supplierKey = product?.supplierId === null || product?.supplierId === undefined ? "general" : String(product.supplierId);
    const current = groups.get(supplierKey) ?? {
      supplierName: product?.supplierName ?? "ผู้จำหน่ายทั่วไป",
      itemCount: 0,
      quantity: 0,
    };
    current.itemCount += 1;
    current.quantity += item.quantity;
    groups.set(supplierKey, current);
    return groups;
  }, new Map<string, { supplierName: string; itemCount: number; quantity: number }>()).values());

  const toggleHeldOrderItem = (item: SalesRecommendation) => {
    if (item.suggestedQuantity <= 0) return;
    setError("");
    setHeldOrderQuantities((current) => {
      const next = { ...current };
      if (next[item.productId]) delete next[item.productId];
      else next[item.productId] = item.suggestedQuantity;
      return next;
    });
  };

  const exportCsv = () => {
    if (!recommendations) return;
    const rows = tab === "sales"
      ? [
        ["สินค้า", "หมวดหมู่", "Supplier", "ยอดขายสัปดาห์ก่อน", "สต็อกปัจจุบัน", "เป้าสต็อก", "แนะนำเติม"],
        ...recommendations.sales.map((item) => [item.productName, item.categoryName, item.supplierName ?? "ผู้จำหน่ายทั่วไป", item.weeklySalesQuantity, item.currentStock, item.targetStock, item.suggestedQuantity]),
      ]
      : [
        ["ลูกค้า", "วันที่ซื้อครั้งล่าสุด", "หายไป (วัน)", "สินค้าที่ซื้อประจำ", "เบอร์โทรศัพท์", "ทะเบียนรถ"],
        ...recommendations.customers.map((customer) => [customer.fullName, dateText(customer.lastPurchaseAt), customer.daysSinceLastPurchase, customerProductText(customer.products), customer.phone ?? "", customer.carPlate ?? ""]),
      ];
    const csv = rows.map((row) => row.map((cell) => `"${String(cell).replaceAll('"', '""')}"`).join(",")).join("\n");
    const url = URL.createObjectURL(new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = tab === "sales" ? "previous-week-stock-recommendations.csv" : "customer-recommendations.csv";
    link.click();
    URL.revokeObjectURL(url);
  };

  return <AdminShell active="recommendations">
    <PageTitle
      title="ระบบแนะนำการสั่งซื้อ"
      subtitle={`อ้างอิงยอดขายสัปดาห์ก่อน ${salesWindowText} • อัปเดต ${recommendations ? dateText(recommendations.generatedAt) : "กำลังโหลด"}`}
    />
    {loading && <div className="api-message">กำลังคำนวณคำแนะนำจากยอดขายของสัปดาห์ก่อน...</div>}
    {error && <div className="api-message error">{error}</div>}
    <section className="data-card rec-card">
      <div className="tabs">
        <button className={tab === "sales" ? "selected" : ""} onClick={() => setTab("sales")} type="button">แนะนำเติมสินค้าตามยอดขาย</button>
        <button className={tab === "customers" ? "selected" : ""} onClick={() => setTab("customers")} type="button">แนะนำตามลูกค้าที่หายไป</button>
      </div>
      <div className="recommendation-tools">
        {tab === "sales" ? <span className="recommendation-rule">ใช้ยอดขายรอบวันจันทร์–อาทิตย์ของสัปดาห์ก่อน โดยคำนวณเป้าสต็อกสำหรับสัปดาห์นี้จากยอดขายสัปดาห์ก่อน + จุดสั่งซื้อ</span> : <>
          <label className="recommendation-filter">แสดงลูกค้าที่ไม่ซื้อซ้ำ
            <select value={inactivityDays} onChange={(event) => setInactivityDays(Number(event.target.value))}>
              <option value={2}>ตั้งแต่ 2 วัน</option>
              <option value={3}>ตั้งแต่ 3 วัน</option>
              <option value={7}>ตั้งแต่ 7 วัน</option>
            </select>
          </label>
          <span className="recommendation-rule">เรียงจากลูกค้าที่หายไปนานที่สุด พร้อมสินค้าที่ลูกค้าคนนั้นเคยซื้อสะสมมากที่สุด</span>
        </>}
        <button onClick={exportCsv} type="button"><Download size={16} /> ส่งออก</button>
        <button aria-label="รีเฟรชคำแนะนำ" onClick={() => void loadRecommendations()} type="button"><RefreshCw size={16} /></button>
      </div>
      {tab === "sales" && heldOrderItems.length > 0 && <div className="recommendation-hold-bar">
        <span><strong>พักรายการไว้แล้ว {heldOrderItems.length} รายการ จาก {heldSupplierGroups.length} Supplier</strong><small>{heldSupplierGroups.map((group) => `${group.supplierName} (${group.itemCount} รายการ)`).join(" • ")} · รวม {numberText(heldOrderTotalQuantity)} หน่วย — ยังไม่สร้างใบสั่งซื้อจริง</small></span>
        <button className="recommendation-clear-button" onClick={() => setHeldOrderQuantities({})} type="button">ล้างรายการพัก</button>
        <Link className="recommendation-confirm-button" href="/inventory-order-create">ตรวจสอบและสร้างใบสั่งซื้อ</Link>
      </div>}
      {tab === "sales" ? <div className="table-wrap"><table><thead><tr>{["สินค้า", "หมวดหมู่", "Supplier", "ขายได้สัปดาห์ก่อน", "สต็อกคงเหลือ", "เป้าสต็อก", "ปริมาณที่แนะนำ", "สั่งซื้อ"].map((title) => <th key={title}>{title}</th>)}</tr></thead><tbody>
        {sales.map((item) => {
          const stockRatio = item.targetStock > 0 ? Math.min(100, item.currentStock / item.targetStock * 100) : 100;
          const isHeld = Number(heldOrderQuantities[item.productId] ?? 0) > 0;
          return <tr key={item.productId}>
            <td><strong>{item.productName}</strong><small className="table-subtext">หน่วย: {item.unit}</small></td>
            <td>{item.categoryName}</td>
            <td>{item.supplierName ?? "ผู้จำหน่ายทั่วไป"}</td>
            <td><strong>{numberText(item.weeklySalesQuantity)} {item.unit}</strong><small className="table-subtext">฿{money(item.weeklyRevenue)}</small></td>
            <td><div className="stock-level"><span>{numberText(item.currentStock)} {item.unit}</span><b>{Math.round(stockRatio)}%</b><i><em style={{ width: `${stockRatio}%` }} /></i></div></td>
            <td>{numberText(item.targetStock)} {item.unit}</td>
            <td className="suggested-qty">{item.suggestedQuantity > 0 ? `+ ${numberText(item.suggestedQuantity)} ${item.unit}` : "ไม่ต้องเติม"}</td>
            <td><TableActionMenu label={`สั่งซื้อสินค้า ${item.productName}`}><button className="table-action-menu-item" disabled={item.suggestedQuantity <= 0} onClick={() => toggleHeldOrderItem(item)} role="menuitem" type="button">{isHeld ? <><Check size={15} /> นำออกจากรายการพัก</> : <><PackagePlus size={15} /> พักรายการสั่งซื้อ</>}</button></TableActionMenu></td>
          </tr>;
        })}
        {!loading && sales.length === 0 && <tr><td className="empty-cell" colSpan={8}>ยังไม่มียอดขายในสัปดาห์ก่อน หรือไม่มีสินค้าที่ถึงจุดสั่งซื้อ</td></tr>}
      </tbody></table></div> : <div className="table-wrap"><table><thead><tr>{["ลูกค้า", "ซื้อครั้งล่าสุด", "หายไป", "สินค้าที่ลูกค้าเคยซื้อ", "เบอร์", "ทะเบียนรถ", "เตรียมสินค้า"].map((title) => <th key={title}>{title}</th>)}</tr></thead><tbody>
        {customers.map((customer) => {
          const isPrepared = preparedCustomerIds.includes(customer.customerId);
          return <tr key={customer.customerId}>
            <td><strong>{customer.fullName}</strong><small className="table-subtext">ซื้อมาแล้ว {customer.orderCount} ครั้ง</small></td>
            <td>{dateText(customer.lastPurchaseAt)}</td>
            <td><span className="status-pill s-3">{customer.daysSinceLastPurchase} วัน</span></td>
            <td><div className="customer-recommendation-products">{customer.products.length ? customer.products.map((product) => <span key={product.productId}>{product.productName}<small>{numberText(product.quantityPurchased)} {product.unit}</small></span>) : <span>ยังไม่มีรายละเอียดสินค้า</span>}</div></td>
            <td>{customer.phone ?? "–"}</td>
            <td>{customer.carPlate ?? "–"}</td>
            <td><TableActionMenu label={`เตรียมสินค้าสำหรับ ${customer.fullName}`}><button className="table-action-menu-item" onClick={() => setPreparedCustomerIds((current) => isPrepared ? current.filter((id) => id !== customer.customerId) : [...current, customer.customerId])} role="menuitem" type="button">{isPrepared ? <><Check size={15} /> ยกเลิกเตรียมสินค้า</> : <><PackagePlus size={15} /> เตรียมสินค้า</>}</button></TableActionMenu></td>
          </tr>;
        })}
        {!loading && customers.length === 0 && <tr><td className="empty-cell" colSpan={7}>ยังไม่มีลูกค้าที่ไม่ซื้อซ้ำตามจำนวนวันที่เลือก</td></tr>}
      </tbody></table></div>}
      <div className="recommendation-pagination"><span>{tab === "sales" ? `พบสินค้า ${sales.length} รายการ` : `พบลูกค้าที่ควรติดตาม ${customers.length} ราย`}</span><span>{tab === "sales" ? `เป้าสต็อก = ยอดขายสัปดาห์ก่อน (${salesWindowText}) + จุดสั่งซื้อ` : `เกณฑ์แจ้งเตือน: ไม่ซื้อซ้ำตั้งแต่ ${inactivityDays} วัน`}</span></div>
    </section>
  </AdminShell>;
}
