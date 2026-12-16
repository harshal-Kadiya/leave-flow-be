import {
  decideHrLeaveRequest,
  decideManagerLeaveRequest,
  getHrDashboardAndQueue,
  getLeavePolicies,
  getManagerDashboardAndQueue,
  updateLeavePolicy,
} from "../services/leaveApprovalService.js";

export const getManagerDashboard = async (req, res, next) => {
  try {
    const { status = "all", search = "" } = req.query;
    const data = await getManagerDashboardAndQueue({
      managerUser: req.user,
      statusFilter: status,
      search,
    });
    res.status(200).json({ success: true, ...data });
  } catch (error) {
    next(error);
  }
};

export const managerDecision = async (req, res, next) => {
  try {
    const { decision, remarks } = req.body;
    const updated = await decideManagerLeaveRequest({
      leaveId: req.params.leaveId,
      managerUser: req.user,
      decision,
      remarks,
    });

    res.status(200).json({
      success: true,
      message:
        decision === "approve"
          ? "Request approved and forwarded to HR"
          : "Request rejected by manager",
      data: updated,
    });
  } catch (error) {
    next(error);
  }
};

export const getHrDashboard = async (req, res, next) => {
  try {
    const { status = "pending_hr", search = "", departmentId = "" } = req.query;
    const data = await getHrDashboardAndQueue({
      statusFilter: status,
      search,
      departmentId,
    });
    res.status(200).json({ success: true, ...data });
  } catch (error) {
    next(error);
  }
};

export const hrDecision = async (req, res, next) => {
  try {
    const { decision, remarks } = req.body;
    const updated = await decideHrLeaveRequest({
      leaveId: req.params.leaveId,
      hrUser: req.user,
      decision,
      remarks,
    });

    res.status(200).json({
      success: true,
      message:
        decision === "approve"
          ? "Leave request approved and balance updated"
          : "Leave request rejected by HR",
      data: updated,
    });
  } catch (error) {
    next(error);
  }
};

export const listPolicies = async (_req, res, next) => {
  try {
    const policies = await getLeavePolicies();
    res.status(200).json({ success: true, data: policies });
  } catch (error) {
    next(error);
  }
};

export const editPolicy = async (req, res, next) => {
  try {
    const updated = await updateLeavePolicy({
      policyId: req.params.id,
      updates: req.body,
      actorId: req.user._id,
    });

    res.status(200).json({
      success: true,
      message: "Leave policy updated successfully",
      data: updated,
    });
  } catch (error) {
    next(error);
  }
};
