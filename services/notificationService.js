import Notification from "../models/Notification.js";

/**
 * Creates a single in-app notification record.
 */
export async function createNotification({
  userId,
  title,
  message,
  type,
  leaveRequestId = null,
}) {
  if (!userId) return null;
  return await Notification.create({
    userId,
    title,
    message,
    type,
    leaveRequestId,
  });
}

/**
 * Creates notifications for multiple users cleanly.
 */
export async function notifyUsers(userIds, payload) {
  const uniqueIds = [
    ...new Set(userIds.filter(Boolean).map((id) => id.toString())),
  ];
  if (uniqueIds.length === 0) return [];

  const docs = uniqueIds.map((userId) => ({
    userId,
    title: payload.title,
    message: payload.message,
    type: payload.type,
    leaveRequestId: payload.leaveRequestId || null,
  }));

  return await Notification.insertMany(docs);
}
