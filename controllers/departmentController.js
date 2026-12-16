import Department from "../models/Department.js";
import User from "../models/User.js";
import { recordAuditLog } from "../services/auditLogService.js";

/**
 * GET /api/departments
 */
export const getDepartments = async (req, res, next) => {
  try {
    const includeInactive =
      req.query.includeInactive === "true" && req.user.role === "hr";
    const filter = includeInactive ? {} : { status: "active" };

    const departments = await Department.find(filter).sort({ name: 1 }).lean();

    const counts = await User.aggregate([
      { $match: { status: "active", departmentId: { $ne: null } } },
      { $group: { _id: "$departmentId", count: { $sum: 1 } } },
    ]);

    const countMap = new Map(
      counts.map((item) => [item._id.toString(), item.count])
    );

    const enriched = departments.map((dept) => ({
      ...dept,
      employeeCount: countMap.get(dept._id.toString()) || 0,
    }));

    res.status(200).json({
      success: true,
      departments: enriched,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/departments
 */
export const createDepartment = async (req, res, next) => {
  try {
    const { name, description = "", status = "active" } = req.body;

    if (!name || !name.trim()) {
      return res.status(400).json({
        success: false,
        message: "Department name is required",
      });
    }

    const normalizedName = name.trim();
    const existing = await Department.findOne({
      name: { $regex: new RegExp(`^${normalizedName}$`, "i") },
    });

    if (existing) {
      return res.status(409).json({
        success: false,
        message: "A department with this name already exists",
      });
    }

    const department = await Department.create({
      name: normalizedName,
      description: description.trim(),
      status: status === "inactive" ? "inactive" : "active",
    });

    await recordAuditLog({
      userId: req.user._id,
      action: "CREATE_DEPARTMENT",
      entityType: "department",
      entityId: department._id,
      details: { name: department.name, status: department.status },
    });

    res.status(201).json({
      success: true,
      department: { ...department.toObject(), employeeCount: 0 },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * PUT /api/departments/:id
 */
export const updateDepartment = async (req, res, next) => {
  try {
    const { name, description, status } = req.body;

    const department = await Department.findById(req.params.id);
    if (!department) {
      return res.status(404).json({
        success: false,
        message: "Department not found",
      });
    }

    const normalizedName = name !== undefined ? name.trim() : department.name;
    const conflict = await Department.findOne({
      _id: { $ne: department._id },
      name: { $regex: new RegExp(`^${normalizedName}$`, "i") },
    });

    if (conflict) {
      return res.status(409).json({
        success: false,
        message: "Another department with this name already exists",
      });
    }

    const before = {
      name: department.name,
      description: department.description,
      status: department.status,
    };

    department.name = normalizedName;
    if (description !== undefined) department.description = description.trim();
    if (status === "active" || status === "inactive") department.status = status;

    await department.save();

    const employeeCount = await User.countDocuments({
      departmentId: department._id,
      status: "active",
    });

    await recordAuditLog({
      userId: req.user._id,
      action: "UPDATE_DEPARTMENT",
      entityType: "department",
      entityId: department._id,
      details: {
        before,
        after: {
          name: department.name,
          description: department.description,
          status: department.status,
        },
      },
    });

    res.status(200).json({
      success: true,
      department: { ...department.toObject(), employeeCount },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * PATCH /api/departments/:id/deactivate
 */
export const toggleDepartmentStatus = async (req, res, next) => {
  try {
    const department = await Department.findById(req.params.id);
    if (!department) {
      return res.status(404).json({
        success: false,
        message: "Department not found",
      });
    }

    const nextStatus =
      req.body?.status === "active" || req.body?.status === "inactive"
        ? req.body.status
        : department.status === "active"
        ? "inactive"
        : "active";

    const prevStatus = department.status;
    department.status = nextStatus;
    await department.save();

    const employeeCount = await User.countDocuments({
      departmentId: department._id,
      status: "active",
    });

    await recordAuditLog({
      userId: req.user._id,
      action: "TOGGLE_DEPARTMENT_STATUS",
      entityType: "department",
      entityId: department._id,
      details: { name: department.name, from: prevStatus, to: nextStatus },
    });

    res.status(200).json({
      success: true,
      department: { ...department.toObject(), employeeCount },
    });
  } catch (error) {
    next(error);
  }
};
