import express from "express";
import {
  exportReportExcel,
  exportReportPdf,
  getAuditLogs,
  getReportSummary,
} from "../controllers/reportController.js";
import { authorize, protect } from "../middleware/authMiddleware.js";

const router = express.Router();

router.use(protect);
router.use(authorize("hr"));

router.get("/summary", getReportSummary);
router.get("/export/pdf", exportReportPdf);
router.get("/export/excel", exportReportExcel);
router.get("/audit-logs", getAuditLogs);

export default router;
