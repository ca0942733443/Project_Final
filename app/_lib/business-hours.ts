export const BUSINESS_HOURS_KEY = "captain-gai-sod-business-hours";
export const BUSINESS_HOURS_CHANGED_EVENT = "business-hours-changed";

export type BusinessHours = {
  openHour: string;
  openMinute: string;
  closeHour: string;
  closeMinute: string;
};

export const defaultBusinessHours: BusinessHours = {
  openHour: "08",
  openMinute: "00",
  closeHour: "22",
  closeMinute: "00",
};

export function loadBusinessHours(): BusinessHours {
  if (typeof window === "undefined") return defaultBusinessHours;

  try {
    const stored = window.localStorage.getItem(BUSINESS_HOURS_KEY);
    if (!stored) return defaultBusinessHours;
    const parsed = JSON.parse(stored) as Partial<BusinessHours>;
    return {
      openHour: parsed.openHour ?? defaultBusinessHours.openHour,
      openMinute: parsed.openMinute ?? defaultBusinessHours.openMinute,
      closeHour: parsed.closeHour ?? defaultBusinessHours.closeHour,
      closeMinute: parsed.closeMinute ?? defaultBusinessHours.closeMinute,
    };
  } catch {
    return defaultBusinessHours;
  }
}

export function saveBusinessHours(hours: BusinessHours) {
  window.localStorage.setItem(BUSINESS_HOURS_KEY, JSON.stringify(hours));
  window.dispatchEvent(new Event(BUSINESS_HOURS_CHANGED_EVENT));
}

export function isBusinessHour(hour: number, hours: BusinessHours) {
  const open = Number(hours.openHour) * 60 + Number(hours.openMinute);
  const close = Number(hours.closeHour) * 60 + Number(hours.closeMinute);
  const hourStart = hour * 60;
  const hourEnd = hourStart + 60;
  if (open === close) return true;
  const overlaps = (start: number, end: number) => Math.max(hourStart, start) < Math.min(hourEnd, end);
  return open < close
    ? overlaps(open, close)
    : overlaps(open, 24 * 60) || overlaps(0, close);
}
