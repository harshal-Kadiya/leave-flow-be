import express from "express";
import {
  applyLeave,
  cancelLeave,
  getLeaveBalances,
  getLeaveHistory,
  getLeaveTypes,
  getMyLeaves,
  updatePendingLeave,
} from "../controllers/leaveController.js";
import { protect } from "../middleware/authMiddleware.js";
import { uploadAttachments } from "../middleware/uploadMiddleware.js";

const router = express.Router();

router.use(protect);

router.get("/types", getLeaveTypes);
router.get("/balances", getLeaveBalances);
router.get("/my", getMyLeaves);
router.get("/", getMyLeaves);
router.post("/", uploadAttachments, applyLeave);
router.put("/:id", uploadAttachments, updatePendingLeave);
router.patch("/:id/cancel", cancelLeave);
router.delete("/:id", cancelLeave);
router.get("/:id/history", getLeaveHistory);

export default router;
