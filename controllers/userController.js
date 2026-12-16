import User from "../models/User.js";
import { recordAuditLog } from "../services/auditLogService.js";
import { ensureUserBalancesForYear } from "../services/leaveBalanceService.js";

/**
 * GET /api/users/my-team
 */
export const getMyTeam = async (req, res, next) => {
  try {
    const users = await User.find({ managerId: req.user._id })
      .select("-password")
      .populate("departmentId", "name status")
      .populate("managerId", "name email")
      .sort({ name: 1 });

    res.status(200).json({
      success: true,
      users,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/users
 */
export const getUsers = async (req, res, next) => {
  try {
    const { search, departmentId, role, status } = req.query;
    const filter = {};

    if (search && search.trim()) {
      const regex = new RegExp(search.trim(), "i");
      filter.$or = [{ name: regex }, { email: regex }, { designation: regex }];
    }

    if (departmentId) filter.departmentId = departmentId;
    if (role) filter.role = role;
    if (status) filter.status = status;

    const users = await User.find(filter)
      .select("-password")
      .populate("departmentId", "name status")
      .populate("managerId", "name email")
      .sort({ name: 1 });

    res.status(200).json({
      success: true,
      users,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/users
 * Creates a user and auto-initializes leaveBalances for the current year.
 */
export const createUser = async (req, res, next) => {
  try {
    const {
      name,
      email,
      password,
      role = "employee",
      departmentId,
      managerId = null,
      designation = "",
      joiningDate,
      phone = "",
      status = "active",
    } = req.body;

    if (!name || !email || !password || !departmentId) {
      return res.status(400).json({
        success: false,
        message: "Name, email, password, and department are required",
      });
    }

    const normalizedEmail = email.toLowerCase().trim();
    const existing = await User.findOne({ email: normalizedEmail });

    if (existing) {
      return res.status(409).json({
        success: false,
        message: "An account with this email already exists",
      });
    }

    const user = await User.create({
      name: name.trim(),
      email: normalizedEmail,
      password,
      role,
      departmentId,
      managerId: managerId || null,
      designation: designation.trim(),
      joiningDate: joiningDate ? new Date(joiningDate) : new Date(),
      phone: phone.trim(),
      status: status === "inactive" ? "inactive" : "active",
    });

    await ensureUserBalancesForYear(user._id, new Date().getFullYear());

    await recordAuditLog({
      userId: req.user._id,
      action: "CREATE_USER",
      entityType: "user",
      entityId: user._id,
      details: {
        name: user.name,
        email: user.email,
        role: user.role,
        departmentId: user.departmentId,
      },
    });

    const populated = await User.findById(user._id)
      .select("-password")
      .populate("departmentId", "name status")
      .populate("managerId", "name email");

    res.status(201).json({
      success: true,
      user: populated,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * PUT /api/users/:id
 */
export const updateUser = async (req, res, next) => {
  try {
    const {
      name,
      email,
      password,
      role,
      departmentId,
      managerId,
      designation,
      joiningDate,
      phone,
      status,
    } = req.body;

    if (req.user._id.toString() === req.params.id && status === "inactive") {
      return res.status(400).json({
        success: false,
        message: "You cannot deactivate your own account",
      });
    }

    const user = await User.findById(req.params.id).select("+password");
    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    const before = {
      name: user.name,
      role: user.role,
      departmentId: user.departmentId,
      managerId: user.managerId,
      status: user.status,
    };

    if (name !== undefined) user.name = name.trim();
    if (email !== undefined) user.email = email.toLowerCase().trim();
    if (password && password.trim()) user.password = password.trim();
    if (role !== undefined) user.role = role;
    if (departmentId !== undefined) user.departmentId = departmentId;
    if (managerId !== undefined) user.managerId = managerId || null;
    if (designation !== undefined) user.designation = designation.trim();
    if (joiningDate !== undefined && joiningDate) {
      user.joiningDate = new Date(joiningDate);
    }
    if (phone !== undefined) user.phone = phone.trim();
    if (status === "active" || status === "inactive") user.status = status;

    await user.save();

    await recordAuditLog({
      userId: req.user._id,
      action: "UPDATE_USER",
      entityType: "user",
      entityId: user._id,
      details: {
        before,
        after: {
          name: user.name,
          role: user.role,
          departmentId: user.departmentId,
          managerId: user.managerId,
          status: user.status,
        },
      },
    });

    const populated = await User.findById(user._id)
      .select("-password")
      .populate("departmentId", "name status")
      .populate("managerId", "name email");

    res.status(200).json({
      success: true,
      user: populated,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * PATCH /api/users/:id/status
 */
export const toggleUserStatus = async (req, res, next) => {
  try {
    const user = await User.findById(req.params.id);
    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    const nextStatus =
      req.body?.status === "active" || req.body?.status === "inactive"
        ? req.body.status
        : user.status === "active"
        ? "inactive"
        : "active";

    if (req.user._id.toString() === req.params.id && nextStatus === "inactive") {
      return res.status(400).json({
        success: false,
        message: "You cannot deactivate your own account",
      });
    }

    const prevStatus = user.status;
    user.status = nextStatus;
    await user.save();

    await recordAuditLog({
      userId: req.user._id,
      action: "TOGGLE_USER_STATUS",
      entityType: "user",
      entityId: user._id,
      details: { name: user.name, from: prevStatus, to: nextStatus },
    });

    const populated = await User.findById(user._id)
      .select("-password")
      .populate("departmentId", "name status")
      .populate("managerId", "name email");

    res.status(200).json({
      success: true,
      user: populated,
    });
  } catch (error) {
    next(error);
  }
};
