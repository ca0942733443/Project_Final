import { Router } from "express";
import type { ResultSetHeader, RowDataPacket } from "mysql2";
import { pool } from "../db/pool";
import { ApiError } from "../utils/api-error";
import { asyncHandler } from "../utils/async-handler";

type RecurrenceType = "ONCE" | "WEEKLY" | "INTERVAL";

interface ScheduleRow extends RowDataPacket {
  id: number;
  supplierId: number;
  supplierName: string;
  startDate: string;
  recurrenceType: RecurrenceType;
  recurrenceWeekday: number | null;
  recurrenceWeekdays: string | null;
  recurrenceIntervalDays: number | null;
  endDate: string | null;
  note: string | null;
}

type ScheduleInput = {
  supplierId?: unknown;
  orderDate?: unknown;
  recurrenceType?: unknown;
  recurrenceWeekday?: unknown;
  recurrenceWeekdays?: unknown;
  recurrenceIntervalDays?: unknown;
  endDate?: unknown;
  note?: unknown;
};

export const supplierOrderSchedulesRouter = Router();

function validId(value: unknown, fieldName: string) {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw new ApiError(400, `${fieldName}ไม่ถูกต้อง`);
  return id;
}

function validDate(value: unknown, fieldName: string) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new ApiError(400, `${fieldName}ไม่ถูกต้อง`);
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) throw new ApiError(400, `${fieldName}ไม่ถูกต้อง`);
  return value;
}

function optionalDate(value: unknown, fieldName: string) {
  if (value === undefined || value === null || value === "") return null;
  return validDate(value, fieldName);
}

function optionalNote(value: unknown) {
  if (typeof value !== "string" || value.trim() === "") return null;
  return value.trim().slice(0, 500);
}

function recurrenceInput(body: ScheduleInput) {
  const recurrenceType = typeof body.recurrenceType === "string" ? body.recurrenceType.toUpperCase() : "ONCE";
  if (recurrenceType !== "ONCE" && recurrenceType !== "WEEKLY" && recurrenceType !== "INTERVAL") {
    throw new ApiError(400, "รูปแบบการเกิดซ้ำไม่ถูกต้อง");
  }
  if (recurrenceType === "WEEKLY") {
    const selectedDays = Array.isArray(body.recurrenceWeekdays) ? body.recurrenceWeekdays : [body.recurrenceWeekday];
    const weekdays = [...new Set(selectedDays.map(Number).filter((weekday) => Number.isInteger(weekday) && weekday >= 0 && weekday <= 6))].sort((left, right) => left - right);
    if (!weekdays.length) throw new ApiError(400, "กรุณาเลือกอย่างน้อยหนึ่งวันในสัปดาห์");
    return { recurrenceType, recurrenceWeekday: weekdays[0], recurrenceWeekdays: weekdays.join(","), recurrenceIntervalDays: null };
  }
  if (recurrenceType === "INTERVAL") {
    const intervalDays = Number(body.recurrenceIntervalDays);
    if (!Number.isInteger(intervalDays) || intervalDays < 1 || intervalDays > 365) throw new ApiError(400, "จำนวนวันต้องอยู่ระหว่าง 1 ถึง 365 วัน");
    return { recurrenceType, recurrenceWeekday: null, recurrenceWeekdays: null, recurrenceIntervalDays: intervalDays };
  }
  return { recurrenceType, recurrenceWeekday: null, recurrenceWeekdays: null, recurrenceIntervalDays: null };
}

function toDate(value: string) { return new Date(`${value}T00:00:00.000Z`); }
function toDateKey(value: Date) { return value.toISOString().slice(0, 10); }
function addDays(value: Date, days: number) { const next = new Date(value); next.setUTCDate(next.getUTCDate() + days); return next; }
function scheduleWeekdays(schedule: ScheduleRow) {
  const weekdays = (schedule.recurrenceWeekdays ?? "").split(",").map(Number).filter((weekday) => Number.isInteger(weekday) && weekday >= 0 && weekday <= 6);
  return weekdays.length ? weekdays : [schedule.recurrenceWeekday ?? toDate(schedule.startDate).getUTCDay()];
}

function occurrencesForRange(schedule: ScheduleRow, from: string, to: string) {
  const rangeStart = toDate(from);
  const rangeEnd = toDate(to);
  const scheduleStart = toDate(schedule.startDate);
  const scheduleEnd = schedule.endDate ? toDate(schedule.endDate) : rangeEnd;
  const until = scheduleEnd < rangeEnd ? scheduleEnd : rangeEnd;
  if (scheduleStart > until) return [];

  if (schedule.recurrenceType === "ONCE") {
    return scheduleStart >= rangeStart && scheduleStart <= until ? [schedule.startDate] : [];
  }
  const occurrences: string[] = [];
  if (schedule.recurrenceType === "WEEKLY") {
    const first = new Date(Math.max(scheduleStart.getTime(), rangeStart.getTime()));
    const weekdays = scheduleWeekdays(schedule);
    for (let date = first; date <= until; date = addDays(date, 1)) {
      if (weekdays.includes(date.getUTCDay())) occurrences.push(toDateKey(date));
    }
    return occurrences;
  }
  const interval = schedule.recurrenceIntervalDays ?? 1;
  const firstRangeDate = new Date(Math.max(scheduleStart.getTime(), rangeStart.getTime()));
  const passedDays = Math.floor((firstRangeDate.getTime() - scheduleStart.getTime()) / 86_400_000);
  const offset = ((interval - (passedDays % interval)) % interval);
  for (let date = addDays(firstRangeDate, offset); date <= until; date = addDays(date, interval)) occurrences.push(toDateKey(date));
  return occurrences;
}

supplierOrderSchedulesRouter.get("/", asyncHandler(async (request, response) => {
  const from = validDate(request.query.from, "วันเริ่มต้น");
  const to = validDate(request.query.to, "วันสิ้นสุด");
  if (from > to) throw new ApiError(400, "ช่วงวันที่ไม่ถูกต้อง");
  if (toDate(to).getTime() - toDate(from).getTime() > 366 * 86_400_000) throw new ApiError(400, "ค้นหากำหนดการได้ครั้งละไม่เกิน 1 ปี");
  const [schedules] = await pool.query<ScheduleRow[]>(`
    SELECT sos.supplier_order_schedule_id AS id, sos.supplier_id AS supplierId,
      s.supplier_name AS supplierName, DATE_FORMAT(sos.order_date, '%Y-%m-%d') AS startDate,
      sos.recurrence_type AS recurrenceType, sos.recurrence_weekday AS recurrenceWeekday, sos.recurrence_weekdays AS recurrenceWeekdays,
      sos.recurrence_interval_days AS recurrenceIntervalDays, DATE_FORMAT(sos.end_date, '%Y-%m-%d') AS endDate, sos.note
    FROM supplier_order_schedules sos
    INNER JOIN suppliers s ON s.supplier_id = sos.supplier_id
    WHERE sos.order_date <= ? AND (sos.end_date IS NULL OR sos.end_date >= ?)
    ORDER BY sos.order_date ASC, s.supplier_name ASC, sos.supplier_order_schedule_id ASC
  `, [to, from]);
  const occurrences = schedules.flatMap((schedule) => occurrencesForRange(schedule, from, to).map((orderDate) => ({
    id: schedule.id, supplierId: schedule.supplierId, supplierName: schedule.supplierName, orderDate,
    recurrenceType: schedule.recurrenceType, recurrenceWeekday: schedule.recurrenceWeekday, recurrenceWeekdays: scheduleWeekdays(schedule),
    recurrenceIntervalDays: schedule.recurrenceIntervalDays, endDate: schedule.endDate, note: schedule.note,
  }))).sort((left, right) => left.orderDate.localeCompare(right.orderDate) || left.supplierName.localeCompare(right.supplierName));
  response.json({ success: true, data: occurrences });
}));

supplierOrderSchedulesRouter.post("/", asyncHandler(async (request, response) => {
  const body = request.body as ScheduleInput;
  const supplierId = validId(body.supplierId, "รหัสผู้จำหน่าย");
  const orderDate = validDate(body.orderDate, "วันที่เริ่มต้น");
  const endDate = optionalDate(body.endDate, "วันสิ้นสุด");
  if (endDate && endDate < orderDate) throw new ApiError(400, "วันสิ้นสุดต้องไม่ก่อนวันเริ่มต้น");
  const { recurrenceType, recurrenceWeekday, recurrenceWeekdays, recurrenceIntervalDays } = recurrenceInput(body);
  const note = optionalNote(body.note);
  const [suppliers] = await pool.query<Array<RowDataPacket & { id: number }>>("SELECT supplier_id AS id FROM suppliers WHERE supplier_id = ? LIMIT 1", [supplierId]);
  if (!suppliers[0]) throw new ApiError(404, "ไม่พบผู้จำหน่าย");
  await pool.execute<ResultSetHeader>(`
    INSERT INTO supplier_order_schedules (supplier_id, order_date, recurrence_type, recurrence_weekday, recurrence_weekdays, recurrence_interval_days, end_date, note)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON DUPLICATE KEY UPDATE recurrence_type = VALUES(recurrence_type), recurrence_weekday = VALUES(recurrence_weekday),
      recurrence_weekdays = VALUES(recurrence_weekdays), recurrence_interval_days = VALUES(recurrence_interval_days), end_date = VALUES(end_date), note = VALUES(note)
  `, [supplierId, orderDate, recurrenceType, recurrenceWeekday, recurrenceWeekdays, recurrenceIntervalDays, endDate, note]);
  response.status(201).json({ success: true, data: { supplierId, orderDate, recurrenceType, recurrenceWeekday, recurrenceWeekdays, recurrenceIntervalDays, endDate, note } });
}));

supplierOrderSchedulesRouter.delete("/:id", asyncHandler(async (request, response) => {
  const id = validId(request.params.id, "รหัสกำหนดการ");
  const [result] = await pool.execute<ResultSetHeader>("DELETE FROM supplier_order_schedules WHERE supplier_order_schedule_id = ?", [id]);
  if (result.affectedRows === 0) throw new ApiError(404, "ไม่พบกำหนดการสั่งซื้อ");
  response.status(204).send();
}));
