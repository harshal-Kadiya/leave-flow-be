import mongoose from "mongoose";

const leaveBalanceSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    leaveTypeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "LeaveType",
      required: true,
    },
    year: {
      type: Number,
      required: true,
      default: () => new Date().getFullYear(),
    },
    allocatedLeave: {
      type: Number,
      required: true,
      default: 0,
    },
    usedLeave: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },
    pendingLeave: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },
    availableLeave: {
      type: Number,
      required: true,
      default: 0,
    },
  },
  { timestamps: true }
);

leaveBalanceSchema.index(
  { userId: 1, leaveTypeId: 1, year: 1 },
  { unique: true }
);

const LeaveBalance = mongoose.model("LeaveBalance", leaveBalanceSchema);

export default LeaveBalance;
