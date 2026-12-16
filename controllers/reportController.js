import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";
import AuditLog from "../models/AuditLog.js";
import Department from "../models/Department.js";
import LeaveRequest from "../models/LeaveRequest.js";
import LeaveType from "../models/LeaveType.js";
import User from "../models/User.js";

async function buildReportData({ year, month, leaveTypeId, departmentId }) {
  const targetYear = Number(year) || new Date().getUTCFullYear();
  const rangeStart = month
    ? new Date(Date.UTC(targetYear, Number(month) - 1, 1, 0, 0, 0, 0))
    : new Date(Date.UTC(targetYear, 0, 1, 0, 0, 0, 0));
  const rangeEnd = month
    ? new Date(Date.UTC(targetYear, Number(month), 0, 23, 59, 59, 999))
    : new Date(Date.UTC(targetYear, 11, 31, 23, 59, 59, 999));

  const query = {
    startDate: { $lte: rangeEnd },
    endDate: { $gte: rangeStart },
  };
  if (leaveTypeId && leaveTypeId !== "all") {
    query.leaveTypeId = leaveTypeId;
  }

  const [requests, departments, leaveTypes, users] = await Promise.all([
    LeaveRequest.find(query)
      .populate({
        path: "userId",
        select: "name email departmentId",
        populate: { path: "departmentId", select: "name" },
      })
      .populate("leaveTypeId", "name isPaid")
      .sort({ startDate: -1 })
      .lean(),
    Department.find({ status: "active" }).sort({ name: 1 }).lean(),
    LeaveType.find({}).sort({ name: 1 }).lean(),
    User.find({ status: "active" })
      .select("name email departmentId")
      .populate("departmentId", "name")
      .lean(),
  ]);

  const filteredRequests = departmentId
    ? requests.filter(
        (r) => r.userId?.departmentId?._id?.toString() === departmentId
      )
    : requests;

  const summary = {
    totalRequests: filteredRequests.length,
    approved: 0,
    rejected: 0,
    cancelled: 0,
    pending: 0,
    totalApprovedDays: 0,
  };

  const leaveTypeUsageMap = new Map(
    leaveTypes.map((lt) => [
      lt._id.toString(),
      { name: lt.name, requests: 0, daysTaken: 0 },
    ])
  );

  const deptEmpCounts = new Map();
  for (const u of users) {
    const key = u.departmentId?.toString();
    if (key) deptEmpCounts.set(key, (deptEmpCounts.get(key) || 0) + 1);
  }

  const deptStatsMap = new Map(
    departments.map((d) => [
      d._id.toString(),
      {
        departmentId: d._id,
        department: d.name,
        employees: deptEmpCounts.get(d._id.toString()) || 0,
        requests: 0,
        daysTaken: 0,
        avgPerEmployee: 0,
      },
    ])
  );

  const empStatsMap = new Map(
    users
      .filter(
        (u) => !departmentId || u.departmentId?._id?.toString() === departmentId
      )
      .map((u) => [
        u._id.toString(),
        {
          userId: u._id,
          name: u.name,
          email: u.email,
          department: u.departmentId?.name || "Unassigned",
          totalRequests: 0,
          approvedRequests: 0,
          daysTaken: 0,
          avgDaysPerRequest: 0,
        },
      ])
  );

  for (const r of filteredRequests) {
    if (r.status === "approved") {
      summary.approved += 1;
      summary.totalApprovedDays += r.totalDays || 0;
    } else if (
      r.status === "rejected_by_manager" ||
      r.status === "rejected_by_hr"
    ) {
      summary.rejected += 1;
    } else if (r.status === "cancelled") {
      summary.cancelled += 1;
    } else {
      summary.pending += 1;
    }

    const ltKey = r.leaveTypeId?._id?.toString();
    if (ltKey && leaveTypeUsageMap.has(ltKey)) {
      const entry = leaveTypeUsageMap.get(ltKey);
      entry.requests += 1;
      if (r.status === "approved") entry.daysTaken += r.totalDays || 0;
    }

    const deptKey = r.userId?.departmentId?._id?.toString();
    if (deptKey && deptStatsMap.has(deptKey)) {
      const dEntry = deptStatsMap.get(deptKey);
      dEntry.requests += 1;
      if (r.status === "approved") dEntry.daysTaken += r.totalDays || 0;
    }

    const empKey = r.userId?._id?.toString();
    if (empKey) {
      if (!empStatsMap.has(empKey)) {
        empStatsMap.set(empKey, {
          userId: r.userId._id,
          name: r.userId.name || "Employee",
          email: r.userId.email || "",
          department: r.userId.departmentId?.name || "Unassigned",
          totalRequests: 0,
          approvedRequests: 0,
          daysTaken: 0,
          avgDaysPerRequest: 0,
        });
      }
      const empEntry = empStatsMap.get(empKey);
      empEntry.totalRequests += 1;
      if (r.status === "approved") {
        empEntry.approvedRequests += 1;
        empEntry.daysTaken += r.totalDays || 0;
      }
    }
  }

  const employeeBreakdown = Array.from(empStatsMap.values())
    .map((e) => ({
      ...e,
      avgDaysPerRequest:
        e.approvedRequests > 0
          ? Number((e.daysTaken / e.approvedRequests).toFixed(1))
          : 0,
    }))
    .sort((a, b) => b.daysTaken - a.daysTaken || a.name.localeCompare(b.name));

  const departmentBreakdown = Array.from(deptStatsMap.values()).map((d) => ({
    ...d,
    avgPerEmployee:
      d.employees > 0 ? Number((d.daysTaken / d.employees).toFixed(1)) : 0,
  }));

  return {
    year: targetYear,
    month: month ? Number(month) : null,
    summary,
    leaveTypeUsage: Array.from(leaveTypeUsageMap.values()),
    departmentBreakdown,
    employeeBreakdown,
    requests: filteredRequests,
  };
}

/**
 * GET /api/reports/summary
 */
export const getReportSummary = async (req, res, next) => {
  try {
    const data = await buildReportData(req.query);
    res.status(200).json({
      success: true,
      ...data,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/reports/export/excel
 */
export const exportReportExcel = async (req, res, next) => {
  try {
    const data = await buildReportData(req.query);
    const workbook = new ExcelJS.Workbook();
    workbook.creator = "LeaveFlow";

    const summarySheet = workbook.addWorksheet("Summary");
    summarySheet.addRow(["LeaveFlow Leave Report"]);
    summarySheet.addRow(["Year", data.year, "Month", data.month || "All"]);
    summarySheet.addRow([]);
    summarySheet.addRow(["Metric", "Value"]);
    summarySheet.addRow(["Total Requests", data.summary.totalRequests]);
    summarySheet.addRow(["Approved", data.summary.approved]);
    summarySheet.addRow(["Rejected", data.summary.rejected]);
    summarySheet.addRow(["Cancelled", data.summary.cancelled]);
    summarySheet.addRow(["Total Approved Days", data.summary.totalApprovedDays]);

    const deptSheet = workbook.addWorksheet("Departments");
    deptSheet.addRow(["Department", "Employees", "Requests", "Days Taken", "Avg / Employee"]);
    for (const d of data.departmentBreakdown) {
      deptSheet.addRow([
        d.department,
        d.employees,
        d.requests,
        d.daysTaken,
        d.avgPerEmployee,
      ]);
    }

    const reqSheet = workbook.addWorksheet("Leave Requests");
    reqSheet.addRow(["Employee", "Department", "Leave Type", "Start Date", "End Date", "Days", "Status"]);
    for (const r of data.requests) {
      reqSheet.addRow([
        r.userId?.name || "",
        r.userId?.departmentId?.name || "",
        r.leaveTypeId?.name || "",
        new Date(r.startDate).toISOString().slice(0, 10),
        new Date(r.endDate).toISOString().slice(0, 10),
        r.totalDays,
        r.status,
      ]);
    }

    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="leaveflow-report-${data.year}.xlsx"`
    );
    await workbook.xlsx.write(res);
    res.end();
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/reports/export/pdf
 */
export const exportReportPdf = async (req, res, next) => {
  try {
    const data = await buildReportData(req.query);
    const doc = new PDFDocument({ margin: 40 });

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="leaveflow-report-${data.year}.pdf"`
    );

    doc.pipe(res);
    doc.fontSize(18).text("LeaveFlow — Leave Management Report", { align: "left" });
    doc
      .fontSize(10)
      .fillColor("#475569")
      .text(
        `Period: ${data.month ? `Month ${data.month}, ` : ""}${data.year} | Generated: ${new Date().toISOString().slice(0, 10)}`
      );
    doc.moveDown();

    doc.fillColor("#0f172a").fontSize(13).text("Summary");
    doc.fontSize(10).text(
      `Total Requests: ${data.summary.totalRequests} | Approved: ${data.summary.approved} | Rejected: ${data.summary.rejected} | Cancelled: ${data.summary.cancelled} | Approved Days: ${data.summary.totalApprovedDays}`
    );
    doc.moveDown();

    doc.fontSize(13).text("Department Breakdown");
    for (const d of data.departmentBreakdown) {
      doc
        .fontSize(10)
        .text(
          `${d.department}: ${d.employees} employees, ${d.requests} requests, ${d.daysTaken} days taken (Avg ${d.avgPerEmployee}/emp)`
        );
    }
    doc.moveDown();

    doc.fontSize(13).text("Leave Type Usage");
    for (const lt of data.leaveTypeUsage) {
      doc
        .fontSize(10)
        .text(`${lt.name}: ${lt.requests} requests, ${lt.daysTaken} approved days`);
    }

    doc.end();
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/reports/audit-logs
 */
export const getAuditLogs = async (req, res, next) => {
  try {
    const { action, entityType } = req.query;
    const filter = {};
    if (action && action !== "all") filter.action = action;
    if (entityType && entityType !== "all") filter.entityType = entityType;

    const logs = await AuditLog.find(filter)
      .populate("userId", "name email role")
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();

    res.status(200).json({
      success: true,
      data: logs,
    });
  } catch (error) {
    next(error);
  }
};
