import express from "express";
import {
  createUser,
  getMyTeam,
  getUsers,
  toggleUserStatus,
  updateUser,
} from "../controllers/userController.js";
import { authorize, protect } from "../middleware/authMiddleware.js";

const router = express.Router();

router.use(protect);

router.get("/my-team", authorize("manager", "hr"), getMyTeam);
router.get("/", authorize("hr", "manager"), getUsers);
router.post("/", authorize("hr"), createUser);
router.put("/:id", authorize("hr"), updateUser);
router.patch("/:id/status", authorize("hr"), toggleUserStatus);

export default router;
