import express from "express";
import {
  editPolicy,
  getHrDashboard,
  getManagerDashboard,
  hrDecision,
  listPolicies,
  managerDecision,
} from "../controllers/leaveApprovalController.js";
import { authorize, protect } from "../middleware/authMiddleware.js";

const router = express.Router();

router.use(protect);

router.get("/manager/dashboard", authorize("manager", "hr"), getManagerDashboard);
router.patch("/manager/:leaveId/decision", authorize("manager", "hr"), managerDecision);

router.get("/hr/dashboard", authorize("hr"), getHrDashboard);
router.patch("/hr/:leaveId/decision", authorize("hr"), hrDecision);

router.get("/policies", authorize("manager", "hr"), listPolicies);
router.patch("/policies/:id", authorize("hr"), editPolicy);

export default router;
