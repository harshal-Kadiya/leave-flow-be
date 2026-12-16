import ApprovalHistory from "../models/ApprovalHistory.js";
import Holiday from "../models/Holiday.js";
import LeaveBalance from "../models/LeaveBalance.js";
import LeaveRequest from "../models/LeaveRequest.js";
import LeaveType from "../models/LeaveType.js";
import Notification from "../models/Notification.js";
import User from "../models/User.js";
import { recordAuditLog } from "../services/auditLogService.js";
import {
  addPendingBalance,
  ensureUserBalancesForYear,
  releasePendingBalance,
  restoreUsedBalance,
} from "../services/leaveBalanceService.js";
import {
  createNotification,
  notifyUsers,
} from "../services/notificationService.js";
import {
  calculateTotalDays,
  hasOverlappingLeave,
  normalizeDateStart,
} from "../utils/leaveCalculator.js";

async function attachHistoryToRequests(requests) {
  if (!requests || requests.length === 0) return [];
  const ids = requests.map((r) => r._id);
  const historyRows = await ApprovalHistory.find({
    leaveRequestId: { $in: ids },
  })
    .populate("reviewerId", "name email role")
    .sort({ actionDate: 1 })
    .lean();

  const map = new Map();
  for (const row of historyRows) {
    const key = row.leaveRequestId.toString();
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(row);
  }

  return requests.map((reqDoc) => {
    const obj = typeof reqDoc.toObject === "function" ? reqDoc.toObject() : reqDoc;
    return {
      ...obj,
      approvalHistory: map.get(obj._id.toString()) || [],
    };
  });
}

/**
 * GET /api/leaves/types
 */
export const getLeaveTypes = async (_req, res, next) => {
  try {
    const leaveTypes = await LeaveType.find({ status: "active" }).sort({
      name: 1,
    });
    res.status(200).json({
      success: true,
      data: leaveTypes,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/leaves/balances
 * Employee dashboard API: balance totals, counts by status, upcoming approved leaves, recent notifications.
 */
export const getLeaveBalances = async (req, res, next) => {
  try {
    const currentYear = new Date().getFullYear();
    const balances = await ensureUserBalancesForYear(req.user._id, currentYear);

    const statusCounts = await LeaveRequest.aggregate([
      { $match: { userId: req.user._id } },
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]);

    const summary = {
      total: 0,
      pending_manager: 0,
      pending_hr: 0,
      pendingTotal: 0,
      approved: 0,
      rejected_by_manager: 0,
      rejected_by_hr: 0,
      rejectedTotal: 0,
      cancelled: 0,
    };

    for (const item of statusCounts) {
      if (item._id in summary) summary[item._id] = item.count;
      summary.total += item.count;
    }
    summary.pendingTotal = summary.pending_manager + summary.pending_hr;
    summary.rejectedTotal =
      summary.rejected_by_manager + summary.rejected_by_hr;

    const todayStart = normalizeDateStart(new Date());
    const [upcomingLeaves, upcomingHolidays, recentNotifications] =
      await Promise.all([
        LeaveRequest.find({
          userId: req.user._id,
          status: "approved",
          endDate: { $gte: todayStart },
        })
          .populate("leaveTypeId", "name isPaid")
          .sort({ startDate: 1 })
          .limit(5)
          .lean(),
        Holiday.find({ date: { $gte: todayStart } })
          .sort({ date: 1 })
          .limit(5)
          .lean(),
        Notification.find({ userId: req.user._id })
          .sort({ createdAt: -1 })
          .limit(5)
          .lean(),
      ]);

    res.status(200).json({
      success: true,
      year: currentYear,
      balances,
      summary,
      upcomingLeaves,
      upcomingHolidays,
      recentNotifications,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/leaves
 * Applies for leave with Multer attachments, Mon-Sat working day calc, overlap & balance checks.
 */
export const applyLeave = async (req, res, next) => {
  try {
    const {
      leaveTypeId,
      startDate,
      endDate,
      duration = "full",
      halfDaySession = null,
      reason,
    } = req.body;

    if (!leaveTypeId || !startDate || !endDate || !reason) {
      return res.status(400).json({
        success: false,
        message: "Leave type, start date, end date, and reason are required.",
      });
    }

    if (reason.trim().length < 3) {
      return res.status(400).json({
        success: false,
        message: "Reason must be at least 3 characters long.",
      });
    }

    const leaveType = await LeaveType.findOne({
      _id: leaveTypeId,
      status: "active",
    });
    if (!leaveType) {
      return res.status(404).json({
        success: false,
        message: "Selected leave type is invalid or inactive.",
      });
    }

    const { totalDays, error: daysError } = await calculateTotalDays({
      startDate,
      endDate,
      duration,
    });

    if (daysError || totalDays <= 0) {
      return res.status(400).json({
        success: false,
        message: daysError || "Invalid leave duration.",
      });
    }

    const attachments = (req.files || []).map((file) => ({
      fileName: file.originalname,
      filePath: `/uploads/${file.filename}`,
      mimeType: file.mimetype,
    }));

    if (leaveType.requiresDocument && attachments.length === 0) {
      return res.status(400).json({
        success: false,
        message: `${leaveType.name} requires a supporting document attachment (PDF, JPG, or PNG).`,
      });
    }

    const overlap = await hasOverlappingLeave({
      userId: req.user._id,
      startDate,
      endDate,
    });

    if (overlap) {
      return res.status(409).json({
        success: false,
        message:
          "You already have an active or pending leave request overlapping these dates.",
      });
    }

    const requestYear =
      normalizeDateStart(startDate)?.getUTCFullYear() ||
      new Date().getFullYear();

    await ensureUserBalancesForYear(req.user._id, requestYear);
    const balance = await LeaveBalance.findOne({
      userId: req.user._id,
      leaveTypeId: leaveType._id,
      year: requestYear,
    });

    const isUnlimited = !leaveType.isPaid && leaveType.annualAllowance === 0;
    if (!isUnlimited) {
      const available = balance ? balance.availableLeave : 0;
      if (available < totalDays) {
        return res.status(400).json({
          success: false,
          message: `Insufficient ${leaveType.name} balance. Available: ${available} day(s), Requested: ${totalDays} day(s).`,
        });
      }
    }

    // Rule: If a manager (or hr) applies, skip level 1 and route straight to HR ("pending_hr").
    const skipsManager =
      req.user.role === "manager" ||
      req.user.role === "hr" ||
      !req.user.managerId;
    const initialStatus = skipsManager ? "pending_hr" : "pending_manager";

    const leaveRequest = await LeaveRequest.create({
      userId: req.user._id,
      leaveTypeId: leaveType._id,
      managerId: req.user.managerId || null,
      startDate: normalizeDateStart(startDate),
      endDate: normalizeDateStart(endDate),
      duration: duration === "half" ? "half" : "full",
      halfDaySession:
        duration === "half"
          ? halfDaySession === "second"
            ? "second"
            : "first"
          : null,
      totalDays,
      reason: reason.trim(),
      attachments,
      status: initialStatus,
    });

    await addPendingBalance(
      req.user._id,
      leaveType._id,
      requestYear,
      totalDays
    );

    await createNotification({
      userId: req.user._id,
      title: "Leave Request Submitted",
      message: `Your ${leaveType.name} request for ${totalDays} day(s) has been submitted (${initialStatus.replace(/_/g, " ")}).`,
      type: "submitted",
      leaveRequestId: leaveRequest._id,
    });

    if (initialStatus === "pending_manager" && req.user.managerId) {
      await createNotification({
        userId: req.user.managerId,
        title: "New Leave Request to Review",
        message: `${req.user.name} requested ${totalDays} day(s) of ${leaveType.name}.`,
        type: "sent_to_manager",
        leaveRequestId: leaveRequest._id,
      });
    } else {
      const hrUsers = await User.find({ role: "hr", status: "active" })
        .select("_id")
        .lean();
      await notifyUsers(
        hrUsers.map((u) => u._id),
        {
          title: "Leave Request Routed to HR",
          message: `${req.user.name} (${req.user.role}) submitted a ${leaveType.name} request for ${totalDays} day(s).`,
          type: "forwarded_to_hr",
          leaveRequestId: leaveRequest._id,
        }
      );
    }

    await recordAuditLog({
      userId: req.user._id,
      action: "SUBMIT_LEAVE",
      entityType: "leaveRequest",
      entityId: leaveRequest._id,
      details: {
        leaveType: leaveType.name,
        totalDays,
        status: initialStatus,
      },
    });

    const populated = await LeaveRequest.findById(leaveRequest._id)
      .populate("leaveTypeId", "name annualAllowance isPaid requiresDocument")
      .populate("managerId", "name email");

    res.status(201).json({
      success: true,
      message: "Leave request submitted successfully",
      data: { ...populated.toObject(), approvalHistory: [] },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * PUT /api/leaves/:id
 * Allows the applicant to edit a pending leave request (pending_manager or pending_hr).
 */
export const updatePendingLeave = async (req, res, next) => {
  try {
    const leave = await LeaveRequest.findById(req.params.id);
    if (!leave) {
      return res.status(404).json({
        success: false,
        message: "Leave request not found.",
      });
    }

    if (leave.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: "You do not have permission to edit this request.",
      });
    }

    if (!["pending_manager", "pending_hr"].includes(leave.status)) {
      return res.status(400).json({
        success: false,
        message: "Only pending leave requests can be edited.",
      });
    }

    const nextLeaveTypeId = req.body.leaveTypeId || leave.leaveTypeId;
    const nextStart = req.body.startDate || leave.startDate;
    const nextEnd = req.body.endDate || leave.endDate;
    const nextDuration = req.body.duration || leave.duration;
    const nextHalfSession =
      nextDuration === "half"
        ? req.body.halfDaySession || leave.halfDaySession || "first"
        : null;
    const nextReason =
      req.body.reason !== undefined ? req.body.reason.trim() : leave.reason;

    if (!nextReason || nextReason.length < 3) {
      return res.status(400).json({
        success: false,
        message: "Reason must be at least 3 characters long.",
      });
    }

    const leaveType = await LeaveType.findOne({
      _id: nextLeaveTypeId,
      status: "active",
    });
    if (!leaveType) {
      return res.status(404).json({
        success: false,
        message: "Selected leave type is invalid or inactive.",
      });
    }

    const { totalDays, error: daysError } = await calculateTotalDays({
      startDate: nextStart,
      endDate: nextEnd,
      duration: nextDuration,
    });
    if (daysError || totalDays <= 0) {
      return res.status(400).json({
        success: false,
        message: daysError || "Invalid leave duration.",
      });
    }

    const totalAttachments =
      (leave.attachments?.length || 0) + (req.files?.length || 0);
    if (leaveType.requiresDocument && totalAttachments === 0) {
      return res.status(400).json({
        success: false,
        message: `${leaveType.name} requires a supporting document attachment (PDF, JPG, or PNG).`,
      });
    }

    const overlap = await hasOverlappingLeave({
      userId: req.user._id,
      startDate: nextStart,
      endDate: nextEnd,
      excludeLeaveId: leave._id,
    });
    if (overlap) {
      return res.status(409).json({
        success: false,
        message:
          "Updated dates overlap with another active or pending leave request.",
      });
    }

    const oldYear = new Date(leave.startDate).getUTCFullYear();
    const newYear =
      normalizeDateStart(nextStart)?.getUTCFullYear() ||
      new Date().getFullYear();

    await releasePendingBalance(
      req.user._id,
      leave.leaveTypeId,
      oldYear,
      leave.totalDays
    );

    const isUnlimited = !leaveType.isPaid && leaveType.annualAllowance === 0;
    if (!isUnlimited) {
      await ensureUserBalancesForYear(req.user._id, newYear);
      const balance = await LeaveBalance.findOne({
        userId: req.user._id,
        leaveTypeId: leaveType._id,
        year: newYear,
      });
      if (!balance || balance.availableLeave < totalDays) {
        await addPendingBalance(
          req.user._id,
          leave.leaveTypeId,
          oldYear,
          leave.totalDays
        );
        return res.status(400).json({
          success: false,
          message: `Insufficient ${leaveType.name} balance for updated duration.`,
        });
      }
    }

    leave.leaveTypeId = leaveType._id;
    leave.startDate = normalizeDateStart(nextStart);
    leave.endDate = normalizeDateStart(nextEnd);
    leave.duration = nextDuration === "half" ? "half" : "full";
    leave.halfDaySession = nextHalfSession;
    leave.totalDays = totalDays;
    leave.reason = nextReason;
    if (req.files && req.files.length > 0) {
      leave.attachments = [
        ...leave.attachments,
        ...req.files.map((file) => ({
          fileName: file.originalname,
          filePath: `/uploads/${file.filename}`,
          mimeType: file.mimetype,
        })),
      ];
    }

    await leave.save();
    await addPendingBalance(req.user._id, leaveType._id, newYear, totalDays);

    await recordAuditLog({
      userId: req.user._id,
      action: "UPDATE_LEAVE",
      entityType: "leaveRequest",
      entityId: leave._id,
      details: { totalDays, startDate: leave.startDate, endDate: leave.endDate },
    });

    const populated = await LeaveRequest.findById(leave._id)
      .populate("leaveTypeId", "name annualAllowance isPaid requiresDocument")
      .populate("managerId", "name email");

    const [withHistory] = await attachHistoryToRequests([populated]);

    res.status(200).json({
      success: true,
      message: "Leave request updated successfully",
      data: withHistory,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/leaves/my (and GET /api/leaves)
 */
export const getMyLeaves = async (req, res, next) => {
  try {
    const { status, leaveTypeId, search, sort = "newest" } = req.query;
    const filter = { userId: req.user._id };

    if (status && status !== "all") {
      filter.status = status;
    }

    if (leaveTypeId && leaveTypeId !== "all") {
      filter.leaveTypeId = leaveTypeId;
    }

    if (search && search.trim()) {
      const regex = new RegExp(search.trim(), "i");
      filter.reason = regex;
    }

    const sortSpec =
      sort === "oldest"
        ? { createdAt: 1 }
        : sort === "startDate"
        ? { startDate: -1 }
        : { createdAt: -1 };

    const leaves = await LeaveRequest.find(filter)
      .populate("leaveTypeId", "name annualAllowance isPaid requiresDocument")
      .populate("managerId", "name email")
      .sort(sortSpec);

    const enriched = await attachHistoryToRequests(leaves);

    res.status(200).json({
      success: true,
      data: enriched,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * PATCH /api/leaves/:id/cancel
 * Employee can cancel while pending_manager or pending_hr.
 * HR can cancel an approved leave (restoring usedLeave).
 */
export const cancelLeave = async (req, res, next) => {
  try {
    const leave = await LeaveRequest.findById(req.params.id).populate(
      "leaveTypeId",
      "name"
    );

    if (!leave) {
      return res.status(404).json({
        success: false,
        message: "Leave request not found.",
      });
    }

    const isOwner = leave.userId.toString() === req.user._id.toString();
    const isHr = req.user.role === "hr";

    if (!isOwner && !isHr) {
      return res.status(403).json({
        success: false,
        message: "You do not have permission to cancel this leave request.",
      });
    }

    const requestYear =
      new Date(leave.startDate).getUTCFullYear() || new Date().getFullYear();

    if (["pending_manager", "pending_hr"].includes(leave.status)) {
      if (!isOwner && !isHr) {
        return res.status(403).json({
          success: false,
          message: "Only the applicant or HR can cancel a pending request.",
        });
      }
      leave.status = "cancelled";
      await leave.save();
      await releasePendingBalance(
        leave.userId,
        leave.leaveTypeId._id || leave.leaveTypeId,
        requestYear,
        leave.totalDays
      );
    } else if (leave.status === "approved") {
      if (!isHr) {
        return res.status(403).json({
          success: false,
          message: "Only HR can cancel an already approved leave request.",
        });
      }
      leave.status = "cancelled";
      await leave.save();
      await restoreUsedBalance(
        leave.userId,
        leave.leaveTypeId._id || leave.leaveTypeId,
        requestYear,
        leave.totalDays
      );
    } else {
      return res.status(400).json({
        success: false,
        message: "This leave request cannot be cancelled in its current status.",
      });
    }

    await createNotification({
      userId: leave.userId,
      title: "Leave Request Cancelled",
      message: `Your ${leave.leaveTypeId?.name || "Leave"} request (${leave.totalDays} day(s)) was cancelled${
        isHr && !isOwner ? " by HR" : ""
      }.`,
      type: "cancelled",
      leaveRequestId: leave._id,
    });

    await recordAuditLog({
      userId: req.user._id,
      action: "CANCEL_LEAVE",
      entityType: "leaveRequest",
      entityId: leave._id,
      details: { totalDays: leave.totalDays, cancelledByRole: req.user.role },
    });

    const populated = await LeaveRequest.findById(leave._id)
      .populate("leaveTypeId", "name annualAllowance isPaid requiresDocument")
      .populate("managerId", "name email");

    const [withHistory] = await attachHistoryToRequests([populated]);

    res.status(200).json({
      success: true,
      message: "Leave request cancelled",
      data: withHistory,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/leaves/:id/history
 */
export const getLeaveHistory = async (req, res, next) => {
  try {
    const history = await ApprovalHistory.find({
      leaveRequestId: req.params.id,
    })
      .populate("reviewerId", "name email role")
      .sort({ actionDate: 1 })
      .lean();

    res.status(200).json({
      success: true,
      data: history,
    });
  } catch (error) {
    next(error);
  }
};
