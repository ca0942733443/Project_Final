"use client";

import {
  Bell,
  CalendarDays,
  ChevronDown,
  ClipboardList,
  Clock3,
  LayoutDashboard,
  Lightbulb,
  MessageCircle,
  Menu,
  Search,
  Settings,
  Store,
  Truck,
  Users,
  WalletCards,
  Warehouse,
  X,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { apiFetch } from "../_lib/api";
import { buildNotificationAlerts, loadNotificationState, NOTIFICATION_STATE_CHANGED, type InventoryNotificationItem, type NotificationAlert } from "../_lib/notifications";

export const THEME_STORAGE_KEY = "captain-gai-sod-theme";

type NotificationInventory = { items: InventoryNotificationItem[] };

function unreadNotificationCount(alerts: NotificationAlert[]) {
  const state = loadNotificationState();
  return alerts.filter((alert) => !state.dismissed.includes(alert.id) && !state.read.includes(alert.id)).length;
}

export type AdminSection =
  | "dashboard"
  | "pos"
  | "suppliers"
  | "stock" // 🟢 เพิ่มประเภท stock
  | "inventory-orders"
  | "recommendations"
  | "customers"
  | "calendar"
  | "employees"
  | "settings"
  | "history"
  | "notifications"
  | "categories"
  | "productmanage"
  | "addproduct"
  | "chats";

const navigation = [
  ["dashboard", "แดชบอร์ดสรุปรายได้", LayoutDashboard, "/"],
  ["pos", "หน้าจอขายหน้าร้าน", Store, "/pos"],
  ["suppliers", "จัดการผู้จำหน่าย", Truck, "/suppliers"],
  ["stock", "จัดการสต็อก", Warehouse, "/stock"], // 🟢 เพิ่มเมนู "จัดการสต็อก" ตรงนี้
  ["inventory-orders", "คำสั่งซื้อสินค้าคงคลัง", ClipboardList, "/inventory-orders"],
  ["recommendations", "ระบบแนะนำการสั่งซื้อ", Lightbulb, "/recommendations"],
  ["chats", "LINE Inbox", MessageCircle, "/chats"],
  ["customers", "บัญชีขายเชื่อ & ลูกค้าประจำ", WalletCards, "/customers"],
  ["employees", "จัดการบัญชีพนักงาน", Users, "/employees"],
] as const;

export default function AdminShell({
  active,
  children,
  contentClassName = "",
  shellClassName = "",
}: {
  active: AdminSection;
  children: React.ReactNode;
  contentClassName?: string;
  shellClassName?: string;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [user, setUser] = useState<{ fullName: string; role: "owner" | "cashier" | "stock" } | null>(null);
  const [notificationCount, setNotificationCount] = useState(0);
  const terminalTitle = "POS Terminal";
  const roleLabel = user?.role === "cashier" ? "แคชเชียร์" : user?.role === "stock" ? "พนักงานคลัง" : "เจ้าของร้าน";

  useEffect(() => {
    const storedUser = window.sessionStorage.getItem("authUser");
    if (!storedUser) return;
    try { setUser(JSON.parse(storedUser)); } catch { window.sessionStorage.removeItem("authUser"); }
  }, []);

  useEffect(() => {
    const storedTheme = window.localStorage.getItem(THEME_STORAGE_KEY);
    document.documentElement.classList.toggle("dark-mode", storedTheme === "dark");
  }, []);

  useEffect(() => {
    let cancelled = false;
    let alerts: NotificationAlert[] = [];
    const syncCount = () => setNotificationCount(unreadNotificationCount(alerts));
    apiFetch<NotificationInventory>("/inventory")
      .then(({ items }) => {
        alerts = buildNotificationAlerts(items);
        if (!cancelled) syncCount();
      })
      .catch(() => {
        if (!cancelled) setNotificationCount(0);
      });
    window.addEventListener(NOTIFICATION_STATE_CHANGED, syncCount);
    return () => {
      cancelled = true;
      window.removeEventListener(NOTIFICATION_STATE_CHANGED, syncCount);
    };
  }, []);

  const logout = () => {
    window.sessionStorage.removeItem("authToken");
    window.sessionStorage.removeItem("authUser");
    window.location.assign("/login");
  };

  const profileButton = (
    <button className="profile" onClick={logout} title="ออกจากระบบ" type="button">
      <div className="avatar">{user?.fullName.charAt(0) ?? "ก"}</div>
      <div>
        <strong>{user?.fullName ?? "กัปตันอูด้ง"}</strong>
        <span>{roleLabel}</span>
      </div>
      <ChevronDown size={14} />
    </button>
  );

  return (
    <div className={`app-shell ${shellClassName}`}>
      {menuOpen && <button className="backdrop" onClick={() => setMenuOpen(false)} aria-label="ปิดเมนู" />}
      <aside className={`sidebar ${menuOpen ? "open" : ""}`}>
        <div className="brand">
          <strong>CAPTAIN GAI SOD</strong>
          <span>Main Branch</span>
          <button className="close-menu" onClick={() => setMenuOpen(false)} aria-label="ปิดเมนู"><X size={20} /></button>
        </div>
        <nav>
          {navigation.map(([id, label, Icon, href]) => (
            <Link className={active === id ? "active" : ""} href={href} key={id} onClick={() => setMenuOpen(false)}>
              <Icon size={19} /><span>{label}</span>
            </Link>
          ))}
        </nav>
        <Link className={`settings ${active === "settings" ? "active-setting" : ""}`} href="/settings"><Settings size={18} /><span>ตั้งค่า</span></Link>
      </aside>

      <div className="app-main">
        <header className="topbar">
          <button className="menu-button" onClick={() => setMenuOpen(true)} aria-label="เปิดเมนู"><Menu /></button>
          <strong className="terminal">{terminalTitle}</strong>
          <label className="search"><Search size={15} /><input aria-label="ค้นหา" placeholder={active === "customers" ? "ค้นหารายชื่อลูกค้า..." : "ค้นหา..."} /></label>
          <Link className={`icon-button ${active === "calendar" ? "header-active" : ""}`} aria-label="ปฏิทินวันหยุด" href="/calendar"><CalendarDays size={17} /></Link>
          <Link className={`icon-button notification-bell ${active === "notifications" ? "header-active" : ""}`} aria-label={`การแจ้งเตือน ${notificationCount} รายการ`} href="/notifications"><Bell size={17} />{notificationCount > 0 && <span className="notification-badge">{notificationCount > 99 ? "99+" : notificationCount}</span>}</Link>
          <Link className={`icon-button ${active === "history" ? "header-active" : ""}`} aria-label="ประวัติ" href="/history"><Clock3 size={17} /></Link>
          {profileButton}
        </header>
        <main className={`content subpage-content section-${active} ${contentClassName}`}>{children}</main>
      </div>
    </div>
  );
}
