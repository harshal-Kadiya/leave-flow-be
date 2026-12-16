import mongoose from "mongoose";

const attachmentSchema = new mongoose.Schema(
  {
    fileName: { type: String, required: true },
    filePath: { type: String, required: true },
    mimeType: { type: String, required: true },
  },
  { _id: false }
);

const leaveRequestSchema = new mongoose.Schema(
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
    managerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    startDate: {
      type: Date,
      required: [true, "Start date is required"],
    },
    endDate: {
      type: Date,
      required: [true, "End date is required"],
    },
    duration: {
      type: String,
      enum: ["full", "half"],
      required: true,
      default: "full",
    },
    halfDaySession: {
      type: String,
      enum: ["first", "second", null],
      default: null,
    },
    totalDays: {
      type: Number,
      required: true,
      min: [0.5, "Total days must be at least 0.5"],
    },
    reason: {
      type: String,
      required: [true, "Reason is required"],
      trim: true,
      minlength: [3, "Reason must be at least 3 characters"],
    },
    attachments: {
      type: [attachmentSchema],
      default: [],
    },
    status: {
      type: String,
      enum: [
        "pending_manager",
        "rejected_by_manager",
        "pending_hr",
        "approved",
        "rejected_by_hr",
        "cancelled",
      ],
      default: "pending_manager",
      required: true,
    },
  },
  { timestamps: true }
);

leaveRequestSchema.index({ userId: 1, startDate: 1 });
leaveRequestSchema.index({ managerId: 1, status: 1 });
leaveRequestSchema.index({ status: 1 });

const LeaveRequest = mongoose.model("LeaveRequest", leaveRequestSchema);

export default LeaveRequest;

