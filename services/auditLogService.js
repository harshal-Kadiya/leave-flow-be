import AuditLog from "../models/AuditLog.js";

/**
 * Appends an immutable audit log entry.
 */
export async function recordAuditLog({
  userId,
  action,
  entityType,
  entityId,
  details = {},
}) {
  if (!userId || !entityId) return null;
  return await AuditLog.create({
    userId,
    action,
    entityType,
    entityId,
    details,
  });
}
