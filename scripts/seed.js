import dotenv from "dotenv";
import mongoose from "mongoose";
import connectDB from "../config/db.js";
import ApprovalHistory from "../models/ApprovalHistory.js";
import AuditLog from "../models/AuditLog.js";
import Department from "../models/Department.js";
import Holiday from "../models/Holiday.js";
import LeaveBalance from "../models/LeaveBalance.js";
import LeaveRequest from "../models/LeaveRequest.js";
import LeaveType from "../models/LeaveType.js";
import Notification from "../models/Notification.js";
import User from "../models/User.js";

dotenv.config();

const DEFAULT_PASSWORD = "Password@123";

async function seedDatabase() {
  try {
    await connectDB();

    await mongoose.connection.dropDatabase();
    await Promise.all([
      Department.syncIndexes(),
      User.syncIndexes(),
      LeaveType.syncIndexes(),
      LeaveBalance.syncIndexes(),
      LeaveRequest.syncIndexes(),
      ApprovalHistory.syncIndexes(),
      Holiday.syncIndexes(),
      Notification.syncIndexes(),
      AuditLog.syncIndexes(),
    ]);

    const [hrDept, engDept, salesDept, opsDept] = await Department.create([
      {
        name: "Human Resources",
        description: "People operations, leave policies, and compliance",
        status: "active",
      },
      {
        name: "Engineering",
        description: "Core product development and platform engineering",
        status: "active",
      },
      {
        name: "Sales",
        description: "Enterprise sales and customer growth",
        status: "active",
      },
      {
        name: "Operations",
        description: "Business operations and vendor management",
        status: "active",
      },
    ]);

    const sneha = await User.create({
      name: "Sneha Kulkarni",
      email: "sneha.hr@leaveflow.io",
      password: DEFAULT_PASSWORD,
      role: "hr",
      departmentId: hrDept._id,
      managerId: null,
      designation: "HR Manager",
      joiningDate: new Date("2023-03-01"),
      phone: "+91 98201 11001",
      status: "active",
    });

    const priya = await User.create({
      name: "Priya Nair",
      email: "priya.manager@leaveflow.io",
      password: DEFAULT_PASSWORD,
      role: "manager",
      departmentId: engDept._id,
      managerId: sneha._id,
      designation: "Engineering Manager",
      joiningDate: new Date("2023-06-15"),
      phone: "+91 98201 11002",
      status: "active",
    });

    const harshal = await User.create({
      name: "Harshal Kadiya",
      email: "harshal.kadiya@leaveflow.io",
      password: DEFAULT_PASSWORD,
      role: "employee",
      departmentId: engDept._id,
      managerId: priya._id,
      designation: "Full-Stack Developer",
      joiningDate: new Date("2024-01-10"),
      phone: "+91 98201 11003",
      status: "active",
    });

    const rohan = await User.create({
      name: "Rohan Mehta",
      email: "rohan.mehta@leaveflow.io",
      password: DEFAULT_PASSWORD,
      role: "employee",
      departmentId: engDept._id,
      managerId: priya._id,
      designation: "Frontend Engineer",
      joiningDate: new Date("2024-04-20"),
      phone: "+91 98201 11004",
      status: "active",
    });

    const kavya = await User.create({
      name: "Kavya Rao",
      email: "kavya.rao@leaveflow.io",
      password: DEFAULT_PASSWORD,
      role: "employee",
      departmentId: salesDept._id,
      managerId: priya._id,
      designation: "Account Executive",
      joiningDate: new Date("2024-08-05"),
      phone: "+91 98201 11005",
      status: "active",
    });

    const [casual, sick, earned, unpaid] = await LeaveType.create([
      {
        name: "Casual",
        annualAllowance: 8,
        isPaid: true,
        requiresDocument: false,
        status: "active",
      },
      {
        name: "Sick",
        annualAllowance: 6,
        isPaid: true,
        requiresDocument: false,
        status: "active",
      },
      {
        name: "Earned / Annual",
        annualAllowance: 10,
        isPaid: true,
        requiresDocument: false,
        status: "active",
      },
      {
        name: "Unpaid",
        annualAllowance: 0,
        isPaid: false,
        requiresDocument: false,
        status: "active",
      },
    ]);

    const currentYear = new Date().getFullYear();

    await Holiday.create([
      {
        name: "Independence Day",
        date: new Date(Date.UTC(currentYear, 7, 15)),
        description: "National Holiday",
        year: currentYear,
      },
      {
        name: "Gandhi Jayanti",
        date: new Date(Date.UTC(currentYear, 9, 2)),
        description: "National Holiday",
        year: currentYear,
      },
      {
        name: "Christmas Day",
        date: new Date(Date.UTC(currentYear, 11, 25)),
        description: "Gazetted Company Holiday",
        year: currentYear,
      },
      {
        name: "New Year's Day",
        date: new Date(Date.UTC(currentYear + 1, 0, 1)),
        description: "Company Holiday",
        year: currentYear + 1,
      },
    ]);

    // Initialize leaveBalances for all 5 users
    const allUsers = [sneha, priya, harshal, rohan, kavya];
    const allTypes = [casual, sick, earned, unpaid];

    for (const user of allUsers) {
      for (const lt of allTypes) {
        let usedLeave = 0;
        let pendingLeave = 0;

        if (user._id.equals(harshal._id)) {
          if (lt._id.equals(casual._id)) pendingLeave = 3;
          if (lt._id.equals(earned._id)) pendingLeave = 0.5;
          if (lt._id.equals(sick._id)) usedLeave = 1;
        }
        if (user._id.equals(rohan._id) && lt._id.equals(casual._id)) {
          pendingLeave = 2;
        }

        await LeaveBalance.create({
          userId: user._id,
          leaveTypeId: lt._id,
          year: currentYear,
          allocatedLeave: lt.annualAllowance,
          usedLeave,
          pendingLeave,
          availableLeave: Math.max(
            0,
            lt.annualAllowance - usedLeave - pendingLeave
          ),
        });
      }
    }

    // Seed 5 sample LeaveRequests across workflow states
    const req1 = await LeaveRequest.create({
      userId: harshal._id,
      leaveTypeId: casual._id,
      managerId: priya._id,
      startDate: new Date(Date.UTC(currentYear, 11, 22)),
      endDate: new Date(Date.UTC(currentYear, 11, 24)),
      duration: "full",
      halfDaySession: null,
      totalDays: 3,
      reason: "Family year-end travel and personal commitments.",
      status: "pending_manager",
    });

    const req2 = await LeaveRequest.create({
      userId: rohan._id,
      leaveTypeId: casual._id,
      managerId: priya._id,
      startDate: new Date(Date.UTC(currentYear, 11, 28)),
      endDate: new Date(Date.UTC(currentYear, 11, 29)),
      duration: "full",
      halfDaySession: null,
      totalDays: 2,
      reason: "Outstation family wedding ceremony.",
      status: "pending_manager",
    });

    const req3 = await LeaveRequest.create({
      userId: harshal._id,
      leaveTypeId: earned._id,
      managerId: priya._id,
      startDate: new Date(Date.UTC(currentYear, 10, 27)),
      endDate: new Date(Date.UTC(currentYear, 10, 27)),
      duration: "half",
      halfDaySession: "first",
      totalDays: 0.5,
      reason: "Morning bank and passport appointment.",
      status: "pending_hr",
    });

    const req4 = await LeaveRequest.create({
      userId: harshal._id,
      leaveTypeId: sick._id,
      managerId: priya._id,
      startDate: new Date(Date.UTC(currentYear, 10, 11)),
      endDate: new Date(Date.UTC(currentYear, 10, 11)),
      duration: "full",
      halfDaySession: null,
      totalDays: 1,
      reason: "Seasonal fever and medical rest.",
      status: "approved",
    });

    const req5 = await LeaveRequest.create({
      userId: rohan._id,
      leaveTypeId: earned._id,
      managerId: priya._id,
      startDate: new Date(Date.UTC(currentYear, 9, 14)),
      endDate: new Date(Date.UTC(currentYear, 9, 15)),
      duration: "full",
      halfDaySession: null,
      totalDays: 2,
      reason: "Personal travel during release freeze.",
      status: "rejected_by_manager",
    });

    await ApprovalHistory.create([
      {
        leaveRequestId: req3._id,
        reviewerId: priya._id,
        approvalLevel: 1,
        decision: "approved",
        remarks: "Sprint tasks covered. Forwarded to HR.",
      },
      {
        leaveRequestId: req4._id,
        reviewerId: priya._id,
        approvalLevel: 1,
        decision: "approved",
        remarks: "Take rest and recover soon.",
      },
      {
        leaveRequestId: req4._id,
        reviewerId: sneha._id,
        approvalLevel: 2,
        decision: "approved",
        remarks: "Approved and deducted from Sick balance.",
      },
      {
        leaveRequestId: req5._id,
        reviewerId: priya._id,
        approvalLevel: 1,
        decision: "rejected",
        remarks: "Critical release deployment scheduled on these dates.",
      },
    ]);

    await Notification.create([
      {
        userId: harshal._id,
        title: "Manager Approved — Forwarded to HR",
        message: "Priya Nair approved your 0.5 day Earned / Annual leave and forwarded it to HR.",
        type: "manager_decision",
        isRead: false,
        leaveRequestId: req3._id,
      },
      {
        userId: harshal._id,
        title: "Leave Request Approved",
        message: "Sneha Kulkarni approved your 1 day Sick leave.",
        type: "final_decision",
        isRead: true,
        leaveRequestId: req4._id,
      },
      {
        userId: priya._id,
        title: "New Leave Requests Pending Review",
        message: "Harshal Kadiya and Rohan Mehta have pending requests awaiting your review.",
        type: "sent_to_manager",
        isRead: false,
        leaveRequestId: req1._id,
      },
      {
        userId: sneha._id,
        title: "Leave Request Awaiting Final HR Approval",
        message: "Harshal Kadiya's 0.5 day Earned / Annual leave is awaiting final HR approval.",
        type: "forwarded_to_hr",
        isRead: false,
        leaveRequestId: req3._id,
      },
    ]);

    await AuditLog.create([
      {
        userId: sneha._id,
        action: "CREATE_USER",
        entityType: "user",
        entityId: harshal._id,
        details: { name: harshal.name, role: harshal.role },
      },
      {
        userId: priya._id,
        action: "APPROVE_LEAVE_L1",
        entityType: "leaveRequest",
        entityId: req3._id,
        details: { nextStatus: "pending_hr" },
      },
      {
        userId: sneha._id,
        action: "APPROVE_LEAVE",
        entityType: "leaveRequest",
        entityId: req4._id,
        details: { totalDays: 1, nextStatus: "approved" },
      },
    ]);

    console.log("\n=== LeaveFlow PDF-Aligned Seed Complete (9 Collections) ===");
    console.log(
      `Departments: ${hrDept.name}, ${engDept.name}, ${salesDept.name}, ${opsDept.name}`
    );
    console.log("LeaveTypes: Casual (8), Sick (6), Earned / Annual (10), Unpaid (0)");
    console.log("Users (Password: Password@123):");
    console.table([
      { name: sneha.name, email: sneha.email, role: sneha.role },
      { name: priya.name, email: priya.email, role: priya.role },
      { name: harshal.name, email: harshal.email, role: harshal.role },
      { name: rohan.name, email: rohan.email, role: rohan.role },
      { name: kavya.name, email: kavya.email, role: kavya.role },
    ]);

    await mongoose.disconnect();
    process.exit(0);
  } catch (error) {
    console.error("Seed error:", error);
    await mongoose.disconnect();
    process.exit(1);
  }
}

seedDatabase();
