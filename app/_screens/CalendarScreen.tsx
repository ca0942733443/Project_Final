"use client";

import { CalendarDays, ChevronLeft, ChevronRight, Info, MapPin, Plus, Truck, X } from "lucide-react";
import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import AdminShell from "../_components/AdminShell";
import { PageTitle } from "../_components/PageElements";
import { apiFetch, errorMessage } from "../_lib/api";

type HolidayScope = "nationwide" | "bangkok";
type Holiday = { date: string; name: string; scope?: HolidayScope; special?: boolean };
type Supplier = { id: number; name: string };
type RecurrenceType = "ONCE" | "WEEKLY" | "INTERVAL";
type SupplierOrderSchedule = { id: number; supplierId: number; supplierName: string; orderDate: string; recurrenceType: RecurrenceType; recurrenceWeekday: number | null; recurrenceWeekdays: number[]; recurrenceIntervalDays: number | null; endDate: string | null; note: string | null };

const thaiMonths = ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"];
const thaiWeekdays = ["อา", "จ", "อ", "พ", "พฤ", "ศ", "ส"];
const thaiWeekdayNames = ["ทุกวันอาทิตย์", "ทุกวันจันทร์", "ทุกวันอังคาร", "ทุกวันพุธ", "ทุกวันพฤหัสบดี", "ทุกวันศุกร์", "ทุกวันเสาร์"];
const holidays2569: Holiday[] = [
  { date: "2026-01-01", name: "วันขึ้นปีใหม่" }, { date: "2026-01-02", name: "วันหยุดราชการเพิ่มเติม", special: true }, { date: "2026-03-03", name: "วันมาฆบูชา" }, { date: "2026-04-06", name: "วันจักรี" }, { date: "2026-04-13", name: "วันสงกรานต์" }, { date: "2026-04-14", name: "วันสงกรานต์" }, { date: "2026-04-15", name: "วันสงกรานต์" }, { date: "2026-05-01", name: "วันแรงงานแห่งชาติ" }, { date: "2026-05-04", name: "วันฉัตรมงคล" }, { date: "2026-06-01", name: "วันชดเชยวันวิสาขบูชา" }, { date: "2026-06-03", name: "วันเฉลิมพระชนมพรรษาสมเด็จพระนางเจ้าฯ พระบรมราชินี" }, { date: "2026-07-28", name: "วันเฉลิมพระชนมพรรษาพระบาทสมเด็จพระเจ้าอยู่หัว" }, { date: "2026-07-29", name: "วันอาสาฬหบูชา" }, { date: "2026-07-30", name: "วันเข้าพรรษา" }, { date: "2026-08-12", name: "วันแม่แห่งชาติ" }, { date: "2026-10-13", name: "วันนวมินทรมหาราช" }, { date: "2026-10-16", name: "วันหยุดราชการกรณีพิเศษ (เฉพาะ กทม.)", scope: "bangkok", special: true }, { date: "2026-10-23", name: "วันปิยมหาราช" }, { date: "2026-12-07", name: "วันชดเชยวันพ่อแห่งชาติ / วันชาติ" }, { date: "2026-12-10", name: "วันรัฐธรรมนูญ" }, { date: "2026-12-16", name: "วันหยุดราชการกรณีพิเศษ", special: true }, { date: "2026-12-31", name: "วันสิ้นปี" },
];

function dateKey(year: number, month: number, date: number) { return `${year}-${String(month + 1).padStart(2, "0")}-${String(date).padStart(2, "0")}`; }
function thaiDate(date: string) { return new Intl.DateTimeFormat("th-TH", { day: "numeric", month: "long", year: "numeric" }).format(new Date(`${date}T00:00:00`)); }
function recurrenceSummary(schedule: SupplierOrderSchedule) {
  if (schedule.recurrenceType === "WEEKLY") {
    const weekdays = schedule.recurrenceWeekdays.length ? schedule.recurrenceWeekdays : [schedule.recurrenceWeekday ?? 0];
    return `ทุก ${weekdays.map((weekday) => thaiWeekdays[weekday]).join(" · ")}`;
  }
  if (schedule.recurrenceType === "INTERVAL") return `ทุก ${schedule.recurrenceIntervalDays ?? 1} วัน`;
  return "ครั้งเดียว";
}

export default function CalendarScreen() {
  const today = new Date();
  const [viewMonth, setViewMonth] = useState(today.getMonth());
  const [viewYear, setViewYear] = useState(today.getFullYear());
  const [includeBangkok, setIncludeBangkok] = useState(true);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [schedules, setSchedules] = useState<SupplierOrderSchedule[]>([]);
  const [loadError, setLoadError] = useState("");
  const [modalOpen, setModalOpen] = useState(false);
  const [selectedDate, setSelectedDate] = useState(dateKey(today.getFullYear(), today.getMonth(), today.getDate()));
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [recurrenceType, setRecurrenceType] = useState<RecurrenceType>("ONCE");
  const [recurrenceWeekdays, setRecurrenceWeekdays] = useState<number[]>([1]);

  const monthStart = dateKey(viewYear, viewMonth, 1);
  const monthEnd = dateKey(viewYear, viewMonth, new Date(viewYear, viewMonth + 1, 0).getDate());
  const loadSchedules = useCallback(async () => {
    setLoadError("");
    try {
      const [supplierRows, scheduleRows] = await Promise.all([
        apiFetch<Supplier[]>("/suppliers"),
        apiFetch<SupplierOrderSchedule[]>(`/supplier-order-schedules?from=${monthStart}&to=${monthEnd}`),
      ]);
      setSuppliers(supplierRows);
      setSchedules(scheduleRows);
    } catch (error) { setLoadError(errorMessage(error)); }
  }, [monthEnd, monthStart]);
  useEffect(() => { void loadSchedules(); }, [loadSchedules]);

  const holidays = useMemo(() => holidays2569.filter((holiday) => includeBangkok || holiday.scope !== "bangkok"), [includeBangkok]);
  const holidaysByDate = useMemo(() => new Map(holidays.map((holiday) => [holiday.date, holiday])), [holidays]);
  const schedulesByDate = useMemo(() => schedules.reduce((map, schedule) => {
    map.set(schedule.orderDate, [...(map.get(schedule.orderDate) ?? []), schedule]);
    return map;
  }, new Map<string, SupplierOrderSchedule[]>()), [schedules]);
  const monthHolidays = holidays.filter((holiday) => Number(holiday.date.slice(5, 7)) === viewMonth + 1 && Number(holiday.date.slice(0, 4)) === viewYear);
  const firstWeekday = new Date(viewYear, viewMonth, 1).getDay();
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  const calendarDays = Array.from({ length: firstWeekday + daysInMonth }, (_, index) => index < firstWeekday ? null : index - firstWeekday + 1);

  const changeMonth = (direction: -1 | 1) => { const next = new Date(viewYear, viewMonth + direction, 1); setViewMonth(next.getMonth()); setViewYear(next.getFullYear()); };
  const openScheduleModal = (date = selectedDate) => { setSelectedDate(date); setRecurrenceType("ONCE"); setRecurrenceWeekdays([1]); setModalOpen(true); };
  const toggleRecurrenceWeekday = (weekday: number) => setRecurrenceWeekdays((current) => current.includes(weekday) ? current.filter((item) => item !== weekday) : [...current, weekday].sort((left, right) => left - right));
  const saveSchedule = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); const form = new FormData(event.currentTarget); setSaving(true); setLoadError("");
    try {
      await apiFetch("/supplier-order-schedules", { method: "POST", body: JSON.stringify({ supplierId: Number(form.get("supplierId")), orderDate: form.get("orderDate"), recurrenceType, recurrenceWeekdays, recurrenceIntervalDays: Number(form.get("recurrenceIntervalDays")), endDate: form.get("endDate"), note: form.get("note") }) });
      setModalOpen(false); await loadSchedules();
    } catch (error) { setLoadError(errorMessage(error)); } finally { setSaving(false); }
  };
  const deleteSchedule = async (id: number) => {
    setDeletingId(id); setLoadError("");
    try { await apiFetch(`/supplier-order-schedules/${id}`, { method: "DELETE" }); await loadSchedules(); } catch (error) { setLoadError(errorMessage(error)); } finally { setDeletingId(null); }
  };

  return <AdminShell active="calendar" contentClassName="calendar-page">
    <PageTitle title="ปฏิทิน" subtitle="วันหยุดราชการ และกำหนดวันที่สามารถสั่งซื้อจากผู้จำหน่าย" />
    {loadError && <div className="api-message error">{loadError}</div>}
    <div className="calendar-layout">
      <section className="data-card calendar-card">
        <div className="calendar-toolbar">
          <div><span className="calendar-toolbar-eyebrow"><CalendarDays size={16} /> ปฏิทินประจำเดือน</span><h2>{thaiMonths[viewMonth]} {viewYear + 543}</h2></div>
          <div className="calendar-toolbar-actions"><button className="calendar-add-schedule" onClick={() => openScheduleModal(monthStart)} type="button"><Plus size={17} /> บันทึกกำหนดการ</button><div className="calendar-month-controls"><button aria-label="เดือนก่อนหน้า" onClick={() => changeMonth(-1)} type="button"><ChevronLeft size={20} /></button><label className="calendar-month-select"><span className="sr-only">เลือกเดือน</span><select aria-label="เลือกเดือน" onChange={(event) => setViewMonth(Number(event.target.value))} value={viewMonth}>{thaiMonths.map((month, index) => <option key={month} value={index}>{month} {viewYear + 543}</option>)}</select></label><button aria-label="เดือนถัดไป" onClick={() => changeMonth(1)} type="button"><ChevronRight size={20} /></button></div></div>
        </div>
        <div className="calendar-weekdays">{thaiWeekdays.map((day, index) => <span className={index === 0 ? "is-sunday" : ""} key={day}>{day}</span>)}</div>
        <div className="calendar-grid">{calendarDays.map((day, index) => {
          if (!day) return <div aria-hidden="true" className="calendar-empty" key={`empty-${index}`} />;
          const key = dateKey(viewYear, viewMonth, day); const holiday = holidaysByDate.get(key); const daySchedules = schedulesByDate.get(key) ?? [];
          const isToday = viewYear === today.getFullYear() && viewMonth === today.getMonth() && day === today.getDate(); const weekday = new Date(viewYear, viewMonth, day).getDay();
          return <button className={`calendar-day${holiday ? " is-holiday" : ""}${daySchedules.length ? " has-schedule" : ""}${weekday === 0 ? " is-sunday" : ""}${isToday ? " is-today" : ""}`} key={key} onClick={() => openScheduleModal(key)} title={daySchedules.length ? "คลิกเพื่อเพิ่มกำหนดการในวันนี้" : holiday?.name} type="button"><span className="calendar-date-number">{day}</span>{holiday && <span className="calendar-holiday-name">{holiday.name}</span>}{daySchedules.map((schedule) => <span className="calendar-schedule-name" key={schedule.id}><Truck size={11} /> {schedule.supplierName}</span>)}</button>;
        })}</div>
      </section>
      <aside className="calendar-side-panel">
        <section className="data-card calendar-filter-card"><div className="calendar-side-heading"><Info size={18} /><div><h2>ขอบเขตวันหยุด</h2><p>เลือกการแสดงผลตามพื้นที่</p></div></div><label className="calendar-toggle"><input checked={includeBangkok} onChange={(event) => setIncludeBangkok(event.target.checked)} type="checkbox" /><span>รวมวันหยุดเฉพาะกรุงเทพมหานคร</span></label></section>
        <section className="data-card calendar-schedule-list"><div className="calendar-side-heading"><Truck size={18} /><div><h2>กำหนดสั่งซื้อเดือนนี้</h2><p>{schedules.length} รายการ</p></div></div>{schedules.length ? <ul>{schedules.map((schedule) => <li key={`${schedule.id}-${schedule.orderDate}`}><span>{new Date(`${schedule.orderDate}T00:00:00`).getDate()}</span><div><strong>{schedule.supplierName}</strong><small>{thaiDate(schedule.orderDate)} · {recurrenceSummary(schedule)}{schedule.note ? ` · ${schedule.note}` : ""}</small></div><button aria-label={`ลบชุดกำหนดการ ${schedule.supplierName}`} disabled={deletingId === schedule.id} onClick={() => void deleteSchedule(schedule.id)} type="button"><X size={15} /></button></li>)}</ul> : <div className="calendar-no-holiday">ยังไม่มีกำหนดการสั่งซื้อในเดือนนี้</div>}</section>
        <section className="data-card calendar-holiday-list"><div className="calendar-side-heading"><CalendarDays size={18} /><div><h2>วันหยุดในเดือนนี้</h2><p>{monthHolidays.length} วัน</p></div></div>{monthHolidays.length ? <ul>{monthHolidays.map((holiday) => <li key={holiday.date}><span className={holiday.special ? "is-special" : ""}>{new Date(`${holiday.date}T00:00:00`).getDate()}</span><div><strong>{holiday.name}</strong><small>{thaiDate(holiday.date)}{holiday.scope === "bangkok" ? <><MapPin size={12} /> เฉพาะกรุงเทพมหานคร</> : ""}</small></div></li>)}</ul> : <div className="calendar-no-holiday">ไม่มีวันหยุดราชการที่บันทึกไว้ในเดือนนี้</div>}</section>
      </aside>
    </div>
    <div className="calendar-legend"><span><i className="holiday-dot" /> วันหยุดราชการ</span><span><i className="special-dot" /> วันหยุดกรณีพิเศษ</span><span><i className="schedule-dot" /> กำหนดสั่งซื้อจากผู้จำหน่าย</span><span><i className="sunday-dot" /> วันอาทิตย์</span></div>
    {modalOpen && <div className="modal-backdrop" onMouseDown={() => setModalOpen(false)}>
      <form className="modal calendar-schedule-modal" onMouseDown={(event) => event.stopPropagation()} onSubmit={saveSchedule}>
        <button aria-label="ปิด" className="modal-close" onClick={() => setModalOpen(false)} type="button"><X size={20} /></button>
        <div><h2>บันทึกกำหนดการสั่งซื้อ</h2><p className="modal-description">กำหนดวันที่ที่สามารถสั่งสินค้าจากผู้จำหน่ายได้</p></div>
        <label>วันที่เริ่มต้น<input name="orderDate" onChange={(event) => setSelectedDate(event.target.value)} required type="date" value={selectedDate} /></label>
        <label>ผู้จำหน่าย<select defaultValue="" name="supplierId" required><option disabled value="">เลือกผู้จำหน่าย</option>{suppliers.map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}</select></label>
        <label>รูปแบบกำหนดการ<select name="recurrenceType" onChange={(event) => setRecurrenceType(event.target.value as RecurrenceType)} value={recurrenceType}><option value="ONCE">ครั้งเดียว</option><option value="WEEKLY">ทุกสัปดาห์</option><option value="INTERVAL">ทุกจำนวนวันที่กำหนด</option></select></label>
        {recurrenceType === "WEEKLY" && <fieldset className="calendar-weekday-picker"><legend>วันที่สั่งได้ในทุกสัปดาห์</legend><div>{thaiWeekdays.map((weekday, index) => <label key={weekday}><input checked={recurrenceWeekdays.includes(index)} onChange={() => toggleRecurrenceWeekday(index)} type="checkbox" /><span>{weekday}</span></label>)}</div><small>เลือกได้มากกว่าหนึ่งวัน เช่น จ · พ · ศ</small></fieldset>}
        {recurrenceType === "INTERVAL" && <label>สั่งซ้ำทุกกี่วัน<div className="calendar-interval-field"><input defaultValue="3" max="365" min="1" name="recurrenceIntervalDays" required type="number" /><span>วัน</span></div></label>}
        {recurrenceType !== "ONCE" && <label>สิ้นสุดการทำซ้ำ (ไม่บังคับ)<input name="endDate" type="date" /></label>}
        <label>หมายเหตุ (ถ้ามี)<textarea maxLength={500} name="note" placeholder="เช่น รับออเดอร์ถึง 16:00 น." rows={3} /></label>
        {!suppliers.length && <p className="calendar-form-help">ยังไม่มีข้อมูลผู้จำหน่าย กรุณาเพิ่มผู้จำหน่ายก่อนบันทึกกำหนดการ</p>}
        <div className="product-form-actions"><button onClick={() => setModalOpen(false)} type="button">ยกเลิก</button><button className="primary-button" disabled={saving || !suppliers.length} type="submit">{saving ? "กำลังบันทึก..." : "บันทึกกำหนดการ"}</button></div>
      </form>
    </div>}
  </AdminShell>;
}
