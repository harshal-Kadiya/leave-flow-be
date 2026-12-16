import mongoose from "mongoose";

const approvalHistorySchema = new mongoose.Schema(
  {
    leaveRequestId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "LeaveRequest",
      required: true,
      index: true,
    },
    reviewerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    approvalLevel: {
      type: Number,
      enum: [1, 2],
      required: true,
    },
    decision: {
      type: String,
      enum: ["approved", "rejected"],
      required: true,
    },
    remarks: {
      type: String,
      trim: true,
      default: "",
    },
    actionDate: {
      type: Date,
      required: true,
      default: Date.now,
    },
  },
  { timestamps: true }
);

const ApprovalHistory = mongoose.model(
  "ApprovalHistory",
  approvalHistorySchema
);

export default ApprovalHistory;
