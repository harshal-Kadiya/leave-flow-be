import Holiday from "../models/Holiday.js";
import User from "../models/User.js";
import { recordAuditLog } from "../services/auditLogService.js";
import { notifyUsers } from "../services/notificationService.js";
import { normalizeDateStart } from "../utils/leaveCalculator.js";

/**
 * GET /api/holidays
 */
export const getHolidays = async (req, res, next) => {
  try {
    const filter = {};
    if (req.query.year) {
      filter.year = Number(req.query.year);
    }

    const holidays = await Holiday.find(filter).sort({ date: 1 }).lean();

    res.status(200).json({
      success: true,
      data: holidays,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/holidays
 */
export const createHoliday = async (req, res, next) => {
  try {
    const { name, date, description = "" } = req.body;
    if (!name || !date) {
      return res.status(400).json({
        success: false,
        message: "Holiday name and date are required",
      });
    }

const normalizedDate = normalizeDateStart(date);
if (!normalizedDate) {
  return res.status(400).json({
    success: false,
    message: "Please provide a valid holiday date",
  });
}

const existing = await Holiday.findOne({ date: normalizedDate });
if (existing) {
  return res.status(409).json({
    success: false,
    message: "A holiday already exists on this date",
  });
}

const year = normalizedDate.getUTCFullYear();
const holiday = await Holiday.create({
  name: name.trim(),
  date: normalizedDate,
  description: description.trim(),
  year,
});

await recordAuditLog({
  userId: req.user._id,
  action: "CREATE_HOLIDAY",
  entityType: "holiday",
  entityId: holiday._id,
  details: { name: holiday.name, date: holiday.date },
});

const activeUsers = await User.find({ status: "active" })
  .select("_id")
  .lean();
await notifyUsers(
  activeUsers.map((u) => u._id),
  {
    title: "New Company Holiday Added",
    message: `${holiday.name} on ${normalizedDate.toISOString().slice(0, 10)} has been added to the holiday calendar.`,
    type: "holiday",
  }
);

res.status(201).json({
  success: true,
  data: holiday,
});
  } catch (error) {
  next(error);
}
};

/**
 * PUT /api/holidays/:id
 */
export const updateHoliday = async (req, res, next) => {
  try {
    const { name, date, description } = req.body;
    const holiday = await Holiday.findById(req.params.id);

    if (!holiday) {
      return res.status(404).json({
        success: false,
        message: "Holiday not found",
      });
    }

    if (date !== undefined) {
      const normalizedDate = normalizeDateStart(date);
      if (!normalizedDate) {
        return res.status(400).json({
          success: false,
          message: "Please provide a valid holiday date",
        });
      }

      const conflict = await Holiday.findOne({
        _id: { $ne: holiday._id },
        date: normalizedDate,
      });
      if (conflict) {
        return res.status(409).json({
          success: false,
          message: "Another holiday already exists on this date",
        });
      }

      holiday.date = normalizedDate;
      holiday.year = normalizedDate.getUTCFullYear();
    }

    if (name !== undefined) holiday.name = name.trim();
    if (description !== undefined) holiday.description = description.trim();

    await holiday.save();

    await recordAuditLog({
      userId: req.user._id,
      action: "UPDATE_HOLIDAY",
      entityType: "holiday",
      entityId: holiday._id,
      details: { name: holiday.name, date: holiday.date },
    });

    res.status(200).json({
      success: true,
      data: holiday,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * DELETE /api/holidays/:id
 */
export const deleteHoliday = async (req, res, next) => {
  try {
    const holiday = await Holiday.findById(req.params.id);
    if (!holiday) {
      return res.status(404).json({
        success: false,
        message: "Holiday not found",
      });
    }

    const details = { name: holiday.name, date: holiday.date };
    await holiday.deleteOne();

    await recordAuditLog({
      userId: req.user._id,
      action: "DELETE_HOLIDAY",
      entityType: "holiday",
      entityId: holiday._id,
      details,
    });

    res.status(200).json({
      success: true,
      message: "Holiday deleted successfully",
    });
  } catch (error) {
    next(error);
  }
};
