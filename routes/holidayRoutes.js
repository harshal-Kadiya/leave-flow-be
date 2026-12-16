import express from "express";
import {
  createHoliday,
  deleteHoliday,
  getHolidays,
  updateHoliday,
} from "../controllers/holidayController.js";
import { authorize, protect } from "../middleware/authMiddleware.js";

const router = express.Router();

router.use(protect);

router.get("/", getHolidays);
router.post("/", authorize("hr"), createHoliday);
router.put("/:id", authorize("hr"), updateHoliday);
router.delete("/:id", authorize("hr"), deleteHoliday);

export default router;
