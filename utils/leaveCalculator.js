import Holiday from "../models/Holiday.js";
import LeaveRequest from "../models/LeaveRequest.js";

const MS_PER_DAY = 1000 * 60 * 60 * 24;

export function normalizeDateStart(dateInput) {
  if (!dateInput) return null;
  const parsed = new Date(dateInput);
  if (Number.isNaN(parsed.getTime())) return null;

  return new Date(
    Date.UTC(
      parsed.getUTCFullYear(),
      parsed.getUTCMonth(),
      parsed.getUTCDate(),
      0,
      0,
      0,
      0
    )
  );
}

export function normalizeDateEnd(dateInput) {
  if (!dateInput) return null;
  const parsed = new Date(dateInput);
  if (Number.isNaN(parsed.getTime())) return null;

  return new Date(
    Date.UTC(
      parsed.getUTCFullYear(),
      parsed.getUTCMonth(),
      parsed.getUTCDate(),
      23,
      59,
      59,
      999
    )
  );
}

function toIsoDateKey(dateObj) {
  return dateObj.toISOString().slice(0, 10);
}

/**
 * Calculates totalDays on the server using Mon-Sat working days,
 * excluding Sundays and company holidays.
 * Half-day is allowed for one date only and counts as 0.5 day.
 */
export async function calculateTotalDays({
  startDate,
  endDate,
  duration = "full",
}) {
  const start = normalizeDateStart(startDate);
  const end = normalizeDateStart(endDate);

  if (!start || !end) {
    return { totalDays: 0, error: "Please provide valid start and end dates." };
  }

  if (end.getTime() < start.getTime()) {
    return {
      totalDays: 0,
      error: "End date must be on or after the start date.",
    };
  }

  const holidays = await Holiday.find({
    date: { $gte: start, $lte: normalizeDateEnd(end) },
  })
    .select("date")
    .lean();

  const holidayKeys = new Set(
    holidays.map((h) => toIsoDateKey(normalizeDateStart(h.date)))
  );

  if (duration === "half") {
    if (start.getTime() !== end.getTime()) {
      return {
        totalDays: 0,
        error: "Half-day leave can only be applied for a single date.",
      };
    }
    if (start.getUTCDay() === 0 || holidayKeys.has(toIsoDateKey(start))) {
      return {
        totalDays: 0,
        error: "Selected date is a Sunday or company holiday.",
      };
    }
    return { totalDays: 0.5, error: null };
  }

  let workingDays = 0;
  for (
    let ts = start.getTime();
    ts <= end.getTime();
    ts += MS_PER_DAY
  ) {
    const day = new Date(ts);
    const isSunday = day.getUTCDay() === 0;
    const isHoliday = holidayKeys.has(toIsoDateKey(day));
    if (!isSunday && !isHoliday) {
      workingDays += 1;
    }
  }

  if (workingDays <= 0) {
    return {
      totalDays: 0,
      error:
        "Selected range contains only Sundays or company holidays (0 working days).",
    };
  }

  return { totalDays: workingDays, error: null };
}

/**
 * Checks whether an employee already has an active or pending leave overlapping [startDate, endDate].
 */
export async function hasOverlappingLeave({
  userId,
  startDate,
  endDate,
  excludeLeaveId = null,
}) {
  const newStart = normalizeDateStart(startDate);
  const newEnd = normalizeDateEnd(endDate);

  const query = {
    userId,
    status: { $in: ["pending_manager", "pending_hr", "approved"] },
    startDate: { $lte: newEnd },
    endDate: { $gte: newStart },
  };

  if (excludeLeaveId) {
    query._id = { $ne: excludeLeaveId };
  }

  return await LeaveRequest.findOne(query).lean();
}
