import Holiday from "../models/Holiday.js";
import LeaveRequest from "../models/LeaveRequest.js";
import User from "../models/User.js";
import { normalizeDateEnd, normalizeDateStart } from "../utils/leaveCalculator.js";

/**
 * GET /api/calendar?month=YYYY-MM
 * Returns holidays, role-scoped approved leaves, and per-day overlap counts.
 */
export const getCalendarData = async (req, res, next) => {
  try {
    const now = new Date();
    const monthParam = req.query.month; // e.g. "2026-12"
    let year = now.getUTCFullYear();
    let monthIndex = now.getUTCMonth();

    if (monthParam && /^\d{4}-\d{2}$/.test(monthParam)) {
      const [y, m] = monthParam.split("-").map(Number);
      year = y;
      monthIndex = m - 1;
    }

    const rangeStart = new Date(Date.UTC(year, monthIndex, 1, 0, 0, 0, 0));
    const rangeEnd = new Date(Date.UTC(year, monthIndex + 1, 0, 23, 59, 59, 999));

    const leaveFilter = {
      status: "approved",
      startDate: { $lte: rangeEnd },
      endDate: { $gte: rangeStart },
    };

    if (req.user.role === "employee") {
      leaveFilter.userId = req.user._id;
    } else if (req.user.role === "manager") {
      const reportees = await User.find({
        managerId: req.user._id,
        status: "active",
      })
        .select("_id")
        .lean();
      const ids = [req.user._id, ...reportees.map((r) => r._id)];
      leaveFilter.userId = { $in: ids };
    }

    const [holidays, leaves] = await Promise.all([
      Holiday.find({
        date: { $gte: rangeStart, $lte: rangeEnd },
      })
        .sort({ date: 1 })
        .lean(),
      LeaveRequest.find(leaveFilter)
        .populate({
          path: "userId",
          select: "name email departmentId",
          populate: { path: "departmentId", select: "name" },
        })
        .populate("leaveTypeId", "name isPaid")
        .sort({ startDate: 1 })
        .lean(),
    ]);

    const dayLeaveMap = {};
    const msPerDay = 1000 * 60 * 60 * 24;

    for (const leave of leaves) {
      const s = normalizeDateStart(
        new Date(leave.startDate) < rangeStart ? rangeStart : leave.startDate
      );
      const e = normalizeDateStart(
        new Date(leave.endDate) > rangeEnd ? rangeEnd : leave.endDate
      );

      for (let ts = s.getTime(); ts <= e.getTime(); ts += msPerDay) {
        const key = new Date(ts).toISOString().slice(0, 10);
        if (!dayLeaveMap[key]) dayLeaveMap[key] = [];
        dayLeaveMap[key].push({
          leaveId: leave._id,
          userId: leave.userId?._id,
          userName: leave.userId?.name || "Employee",
          leaveType: leave.leaveTypeId?.name || "Leave",
          duration: leave.duration,
          totalDays: leave.totalDays,
        });
      }
    }

    const overlaps = Object.entries(dayLeaveMap)
      .filter(([, list]) => list.length > 1)
      .reduce((acc, [dateKey, list]) => {
        acc[dateKey] = list.length;
        return acc;
      }, {});

    res.status(200).json({
      success: true,
      month: `${year}-${String(monthIndex + 1).padStart(2, "0")}`,
      holidays,
      leaves,
      dayLeaveMap,
      overlaps,
    });
  } catch (error) {
    next(error);
  }
};
