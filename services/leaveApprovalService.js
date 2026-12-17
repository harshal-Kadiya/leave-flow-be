import ApprovalHistory from "../models/ApprovalHistory.js";
import AuditLog from "../models/AuditLog.js";
import Department from "../models/Department.js";
import LeaveBalance from "../models/LeaveBalance.js";
import LeaveRequest from "../models/LeaveRequest.js";
import LeaveType from "../models/LeaveType.js";
import User from "../models/User.js";
import { recordAuditLog } from "./auditLogService.js";
import {
  commitPendingToUsed,
  recalculateBalancesForLeaveType,
  releasePendingBalance,
} from "./leaveBalanceService.js";
import { createNotification, notifyUsers } from "./notificationService.js";
import { normalizeDateEnd, normalizeDateStart } from "../utils/leaveCalculator.js";

function createServiceError(message, statusCode) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

async function enrichRequestsWithHistory(requests) {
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
 * Fetches manager's team requests, summary counts, team balances, and team availability.
 */
export async function getManagerDashboardAndQueue({
  managerUser,
  statusFilter = "all",
  search = "",
}) {
  const reportees = await User.find({
    managerId: managerUser._id,
    status: "active",
  })
    .select("-password")
    .populate("departmentId", "name")
    .sort({ name: 1 })
    .lean();

  const reporteeIds = reportees.map((r) => r._id);

  const allTeamLeaves = await LeaveRequest.find({
    $or: [{ managerId: managerUser._id }, { userId: { $in: reporteeIds } }],
  })
    .populate({
      path: "userId",
      select: "name email designation departmentId managerId",
      populate: { path: "departmentId", select: "name" },
    })
    .populate("leaveTypeId", "name annualAllowance isPaid requiresDocument")
    .sort({ createdAt: -1 });

  const summary = {
    pendingManagerCount: 0,
    forwardedToHrCount: 0,
    approvedCount: 0,
    rejectedCount: 0,
    totalCount: allTeamLeaves.length,
  };

  for (const leave of allTeamLeaves) {
    if (leave.status === "pending_manager") summary.pendingManagerCount += 1;
    else if (leave.status === "pending_hr") summary.forwardedToHrCount += 1;
    else if (leave.status === "approved") summary.approvedCount += 1;
    else if (
      leave.status === "rejected_by_manager" ||
      leave.status === "rejected_by_hr"
    ) {
      summary.rejectedCount += 1;
    }
  }

  const normalizedSearch = search.trim().toLowerCase();
  const filtered = allTeamLeaves.filter((leave) => {
    if (statusFilter && statusFilter !== "all") {
      if (statusFilter === "rejected") {
        if (
          leave.status !== "rejected_by_manager" &&
          leave.status !== "rejected_by_hr"
        ) {
          return false;
        }
      } else if (leave.status !== statusFilter) {
        return false;
      }
    }
    if (!normalizedSearch) return true;

    const empName = leave.userId?.name?.toLowerCase() || "";
    const empEmail = leave.userId?.email?.toLowerCase() || "";
    const typeName = leave.leaveTypeId?.name?.toLowerCase() || "";
    const reason = leave.reason?.toLowerCase() || "";

    return (
      empName.includes(normalizedSearch) ||
      empEmail.includes(normalizedSearch) ||
      typeName.includes(normalizedSearch) ||
      reason.includes(normalizedSearch)
    );
  });

  const queue = await enrichRequestsWithHistory(filtered);

  const currentYear = new Date().getFullYear();
  const balanceDocs = await LeaveBalance.find({
    userId: { $in: reporteeIds },
    year: currentYear,
  })
    .populate("leaveTypeId", "name isPaid")
    .lean();

  const balanceMap = new Map();
  for (const doc of balanceDocs) {
    const key = doc.userId.toString();
    if (!balanceMap.has(key)) balanceMap.set(key, []);
    balanceMap.get(key).push({
      leaveTypeName: doc.leaveTypeId?.name || "Leave",
      allocatedLeave: doc.allocatedLeave,
      usedLeave: doc.usedLeave,
      pendingLeave: doc.pendingLeave,
      availableLeave: doc.availableLeave,
    });
  }

  const teamBalances = reportees.map((emp) => ({
    _id: emp._id,
    name: emp.name,
    email: emp.email,
    designation: emp.designation,
    department: emp.departmentId?.name || "Unassigned",
    balances: balanceMap.get(emp._id.toString()) || [],
  }));

  const todayStart = normalizeDateStart(new Date());
  const upcomingTeamLeaves = allTeamLeaves
    .filter(
      (leave) =>
        ["approved", "pending_hr", "pending_manager"].includes(leave.status) &&
        new Date(leave.endDate) >= todayStart
    )
    .sort((a, b) => new Date(a.startDate) - new Date(b.startDate))
    .slice(0, 10);

  return {
    queue,
    summary,
    teamBalances,
    upcomingTeamLeaves,
  };
}

/**
 * Manager decision (Level 1): approve -> pending_hr; reject -> rejected_by_manager & release pendingLeave.
 */
export async function decideManagerLeaveRequest({
  leaveId,
  managerUser,
  decision,
  remarks = "",
}) {
  if (!["approve", "reject"].includes(decision)) {
    throw createServiceError('Decision must be either "approve" or "reject".', 400);
  }

  const leave = await LeaveRequest.findById(leaveId)
    .populate("userId", "name email managerId")
    .populate("leaveTypeId", "name");

  if (!leave) {
    throw createServiceError("Leave request not found.", 404);
  }

  if (leave.status !== "pending_manager") {
    throw createServiceError(
      "Only requests in pending_manager status can be reviewed by a manager.",
      400
    );
  }

  const isHr = managerUser.role === "hr";
  const isAssignedManager =
    leave.managerId &&
    leave.managerId.toString() === managerUser._id.toString();
  const isReporteeManager =
    leave.userId?.managerId &&
    leave.userId.managerId.toString() === managerUser._id.toString();

  if (!isHr && !isAssignedManager && !isReporteeManager) {
    throw createServiceError(
      "You are not authorized to review this employee's leave request.",
      403
    );
  }

  const trimmedRemarks = remarks?.trim() || "";
  const requestYear =
    new Date(leave.startDate).getUTCFullYear() || new Date().getFullYear();

  if (decision === "approve") {
    leave.status = "pending_hr";
    await leave.save();

    await ApprovalHistory.create({
      leaveRequestId: leave._id,
      reviewerId: managerUser._id,
      approvalLevel: 1,
      decision: "approved",
      remarks: trimmedRemarks,
    });

    await createNotification({
      userId: leave.userId._id,
      title: "Manager Approved — Forwarded to HR",
      message: `${managerUser.name} approved your ${leave.leaveTypeId?.name} request (${leave.totalDays} day(s)) and forwarded it to HR.`,
      type: "manager_decision",
      leaveRequestId: leave._id,
    });

    const hrUsers = await User.find({ role: "hr", status: "active" })
      .select("_id")
      .lean();
    await notifyUsers(
      hrUsers.map((u) => u._id),
      {
        title: "Leave Request Awaiting Final HR Approval",
        message: `${leave.userId.name}'s ${leave.leaveTypeId?.name} (${leave.totalDays} day(s)) was approved by ${managerUser.name}.`,
        type: "forwarded_to_hr",
        leaveRequestId: leave._id,
      }
    );

    await recordAuditLog({
      userId: managerUser._id,
      action: "APPROVE_LEAVE_L1",
      entityType: "leaveRequest",
      entityId: leave._id,
      details: { remarks: trimmedRemarks, nextStatus: "pending_hr" },
    });
  } else {
    leave.status = "rejected_by_manager";
    await leave.save();

    await releasePendingBalance(
      leave.userId._id,
      leave.leaveTypeId._id || leave.leaveTypeId,
      requestYear,
      leave.totalDays
    );

    await ApprovalHistory.create({
      leaveRequestId: leave._id,
      reviewerId: managerUser._id,
      approvalLevel: 1,
      decision: "rejected",
      remarks: trimmedRemarks,
    });

    await createNotification({
      userId: leave.userId._id,
      title: "Leave Request Rejected by Manager",
      message: `${managerUser.name} rejected your ${leave.leaveTypeId?.name} request.${
        trimmedRemarks ? ` Remarks: ${trimmedRemarks}` : ""
      }`,
      type: "manager_decision",
      leaveRequestId: leave._id,
    });

    await recordAuditLog({
      userId: managerUser._id,
      action: "REJECT_LEAVE_L1",
      entityType: "leaveRequest",
      entityId: leave._id,
      details: { remarks: trimmedRemarks, nextStatus: "rejected_by_manager" },
    });
  }

  const populated = await LeaveRequest.findById(leave._id)
    .populate({
      path: "userId",
      select: "name email designation departmentId managerId",
      populate: { path: "departmentId", select: "name" },
    })
    .populate("leaveTypeId", "name annualAllowance isPaid requiresDocument");

  const [withHistory] = await enrichRequestsWithHistory([populated]);
  return withHistory;
}

/**
 * Fetches HR dashboard stats, queue, department stats, recent activity, and leave policies.
 */
export async function getHrDashboardAndQueue({
  statusFilter = "pending_hr",
  search = "",
  departmentId = "",
}) {
  const todayStart = normalizeDateStart(new Date());
  const todayEnd = normalizeDateEnd(new Date());
  const monthStart = new Date(
    Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1)
  );

  const [allLeaves, departments, policies, activeEmployeesCount, recentActivity] =
    await Promise.all([
      LeaveRequest.find({})
        .populate({
          path: "userId",
          select: "name email designation departmentId managerId",
          populate: { path: "departmentId", select: "name" },
        })
        .populate("managerId", "name email")
        .populate("leaveTypeId", "name annualAllowance isPaid requiresDocument")
        .sort({ createdAt: -1 }),
      Department.find({ status: "active" }).sort({ name: 1 }).lean(),
      LeaveType.find({}).sort({ name: 1 }).lean(),
      User.countDocuments({ status: "active" }),
      AuditLog.find({})
        .populate("userId", "name role")
        .sort({ createdAt: -1 })
        .limit(8)
        .lean(),
    ]);

  let onLeaveTodayCount = 0;
  let approvedMonthCount = 0;

  const summary = {
    employeesCount: activeEmployeesCount,
    onLeaveTodayCount: 0,
    pendingHrCount: 0,
    pendingManagerCount: 0,
    approvedCount: 0,
    approvedMonthCount: 0,
    rejectedCount: 0,
    totalDaysApproved: 0,
  };

  const deptStatsMap = new Map(
    departments.map((dept) => [
      dept._id.toString(),
      {
        departmentId: dept._id,
        name: dept.name,
        totalRequests: 0,
        pendingHr: 0,
        approved: 0,
        totalDaysApproved: 0,
      },
    ])
  );

  for (const leave of allLeaves) {
    if (leave.status === "pending_hr") summary.pendingHrCount += 1;
    else if (leave.status === "pending_manager") summary.pendingManagerCount += 1;
    else if (leave.status === "approved") {
      summary.approvedCount += 1;
      summary.totalDaysApproved += leave.totalDays || 0;
      if (new Date(leave.startDate) <= todayEnd && new Date(leave.endDate) >= todayStart) {
        onLeaveTodayCount += 1;
      }
      if (new Date(leave.updatedAt) >= monthStart) {
        approvedMonthCount += 1;
      }
    } else if (
      leave.status === "rejected_by_manager" ||
      leave.status === "rejected_by_hr"
    ) {
      summary.rejectedCount += 1;
    }

    const deptKey = leave.userId?.departmentId?._id?.toString();
    if (deptKey && deptStatsMap.has(deptKey)) {
      const stat = deptStatsMap.get(deptKey);
      stat.totalRequests += 1;
      if (leave.status === "pending_hr") stat.pendingHr += 1;
      if (leave.status === "approved") {
        stat.approved += 1;
        stat.totalDaysApproved += leave.totalDays || 0;
      }
    }
  }

  summary.onLeaveTodayCount = onLeaveTodayCount;
  summary.approvedMonthCount = approvedMonthCount;

  const normalizedSearch = search.trim().toLowerCase();
  const filtered = allLeaves.filter((leave) => {
    if (statusFilter && statusFilter !== "all") {
      if (statusFilter === "rejected") {
        if (
          leave.status !== "rejected_by_manager" &&
          leave.status !== "rejected_by_hr"
        ) {
          return false;
        }
      } else if (leave.status !== statusFilter) {
        return false;
      }
    }
    if (departmentId) {
      const leaveDeptId = leave.userId?.departmentId?._id?.toString() || "";
      if (leaveDeptId !== departmentId) return false;
    }
    if (!normalizedSearch) return true;

    const empName = leave.userId?.name?.toLowerCase() || "";
    const empEmail = leave.userId?.email?.toLowerCase() || "";
    const typeName = leave.leaveTypeId?.name?.toLowerCase() || "";
    const reason = leave.reason?.toLowerCase() || "";

    return (
      empName.includes(normalizedSearch) ||
      empEmail.includes(normalizedSearch) ||
      typeName.includes(normalizedSearch) ||
      reason.includes(normalizedSearch)
    );
  });

  const queue = await enrichRequestsWithHistory(filtered);

  return {
    queue,
    summary,
    departmentStats: Array.from(deptStatsMap.values()),
    policies,
    recentActivity,
  };
}

/**
 * HR decision (Level 2): approve -> approved & commit pendingLeave to usedLeave;
 * reject -> rejected_by_hr & release pendingLeave.
 */
export async function decideHrLeaveRequest({
  leaveId,
  hrUser,
  decision,
  remarks = "",
}) {
  if (!["approve", "reject"].includes(decision)) {
    throw createServiceError('Decision must be either "approve" or "reject".', 400);
  }

  const leave = await LeaveRequest.findById(leaveId)
    .populate("userId", "name email")
    .populate("leaveTypeId", "name annualAllowance isPaid");

  if (!leave) {
    throw createServiceError("Leave request not found.", 404);
  }

  if (leave.status !== "pending_hr") {
    throw createServiceError(
      "Only requests in pending_hr status can be finalized by HR.",
      400
    );
  }

  const trimmedRemarks = remarks?.trim() || "";
  if (decision === "reject" && !trimmedRemarks) {
    throw createServiceError("Rejection reason is required.", 400);
  }
  const requestYear =
    new Date(leave.startDate).getUTCFullYear() || new Date().getFullYear();
  const isUnlimited =
    !leave.leaveTypeId?.isPaid && leave.leaveTypeId?.annualAllowance === 0;

  if (decision === "approve") {
    if (!isUnlimited) {
      const balanceDoc = await LeaveBalance.findOne({
        userId: leave.userId._id,
        leaveTypeId: leave.leaveTypeId._id,
        year: requestYear,
      });
      const maxAllowable =
        (balanceDoc?.availableLeave ?? 0) + (balanceDoc?.pendingLeave ?? 0);
      if (maxAllowable < leave.totalDays) {
        throw createServiceError(
          `Insufficient ${leave.leaveTypeId.name} balance for final approval.`,
          400
        );
      }
    }

    leave.status = "approved";
    await leave.save();

    await commitPendingToUsed(
      leave.userId._id,
      leave.leaveTypeId._id,
      requestYear,
      leave.totalDays
    );

    await ApprovalHistory.create({
      leaveRequestId: leave._id,
      reviewerId: hrUser._id,
      approvalLevel: 2,
      decision: "approved",
      remarks: trimmedRemarks,
    });

    await createNotification({
      userId: leave.userId._id,
      title: "Leave Request Approved",
      message: `HR (${hrUser.name}) approved your ${leave.leaveTypeId.name} request for ${leave.totalDays} day(s).`,
      type: "final_decision",
      leaveRequestId: leave._id,
    });

    await recordAuditLog({
      userId: hrUser._id,
      action: "APPROVE_LEAVE",
      entityType: "leaveRequest",
      entityId: leave._id,
      details: {
        totalDays: leave.totalDays,
        remarks: trimmedRemarks,
        nextStatus: "approved",
      },
    });
  } else {
    leave.status = "rejected_by_hr";
    await leave.save();

    await releasePendingBalance(
      leave.userId._id,
      leave.leaveTypeId._id,
      requestYear,
      leave.totalDays
    );

    await ApprovalHistory.create({
      leaveRequestId: leave._id,
      reviewerId: hrUser._id,
      approvalLevel: 2,
      decision: "rejected",
      remarks: trimmedRemarks,
    });

    await createNotification({
      userId: leave.userId._id,
      title: "Leave Request Rejected by HR",
      message: `HR (${hrUser.name}) rejected your ${leave.leaveTypeId.name} request.${
        trimmedRemarks ? ` Remarks: ${trimmedRemarks}` : ""
      }`,
      type: "final_decision",
      leaveRequestId: leave._id,
    });

    await recordAuditLog({
      userId: hrUser._id,
      action: "REJECT_LEAVE",
      entityType: "leaveRequest",
      entityId: leave._id,
      details: { remarks: trimmedRemarks, nextStatus: "rejected_by_hr" },
    });
  }

  const populated = await LeaveRequest.findById(leave._id)
    .populate({
      path: "userId",
      select: "name email designation departmentId managerId",
      populate: { path: "departmentId", select: "name" },
    })
    .populate("managerId", "name email")
    .populate("leaveTypeId", "name annualAllowance isPaid requiresDocument");

  const [withHistory] = await enrichRequestsWithHistory([populated]);
  return withHistory;
}

export async function getLeavePolicies() {
  return await LeaveType.find({}).sort({ name: 1 }).lean();
}

export async function updateLeavePolicy({ policyId, updates, actorId }) {
  const policy = await LeaveType.findById(policyId);
  if (!policy) {
    throw createServiceError("Leave policy not found.", 404);
  }

  const prevAllowance = policy.annualAllowance;

  if (updates.name !== undefined) policy.name = updates.name.trim();
  if (typeof updates.isPaid === "boolean") policy.isPaid = updates.isPaid;
  if (typeof updates.requiresDocument === "boolean") {
    policy.requiresDocument = updates.requiresDocument;
  }
  if (updates.status === "active" || updates.status === "inactive") {
    policy.status = updates.status;
  }
  if (updates.annualAllowance !== undefined) {
    policy.annualAllowance = Math.max(0, Number(updates.annualAllowance));
  }

  await policy.save();

  if (prevAllowance !== policy.annualAllowance) {
    await recalculateBalancesForLeaveType(policy._id, policy.annualAllowance);
  }

  await recordAuditLog({
    userId: actorId,
    action: "UPDATE_POLICY",
    entityType: "leaveType",
    entityId: policy._id,
    details: {
      name: policy.name,
      annualAllowance: policy.annualAllowance,
      isPaid: policy.isPaid,
      requiresDocument: policy.requiresDocument,
      status: policy.status,
    },
  });

  return policy.toObject();
}
