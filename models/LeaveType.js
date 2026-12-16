import mongoose from "mongoose";

const leaveTypeSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, "Leave type name is required"],
      unique: true,
      trim: true,
    },
    annualAllowance: {
      type: Number,
      required: true,
      min: [0, "Annual allowance cannot be negative"],
      default: 0,
    },
    isPaid: {
      type: Boolean,
      required: true,
      default: true,
    },
    requiresDocument: {
      type: Boolean,
      required: true,
      default: false,
    },
    status: {
      type: String,
      enum: ["active", "inactive"],
      default: "active",
      required: true,
    },
  },
  { timestamps: true }
);

const LeaveType = mongoose.model("LeaveType", leaveTypeSchema);

export default LeaveType;
