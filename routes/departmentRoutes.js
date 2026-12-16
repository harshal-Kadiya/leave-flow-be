import express from "express";
import {
  createDepartment,
  getDepartments,
  toggleDepartmentStatus,
  updateDepartment,
} from "../controllers/departmentController.js";
import { authorize, protect } from "../middleware/authMiddleware.js";

const router = express.Router();

router.use(protect);

router.get("/", getDepartments);
router.post("/", authorize("hr"), createDepartment);
router.put("/:id", authorize("hr"), updateDepartment);
router.patch("/:id/deactivate", authorize("hr"), toggleDepartmentStatus);

export default router;
