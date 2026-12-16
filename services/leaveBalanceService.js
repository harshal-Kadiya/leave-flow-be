import LeaveBalance from "../models/LeaveBalance.js";
import LeaveType from "../models/LeaveType.js";

function recalcAvailable(balance) {
  balance.availableLeave = Math.max(
    0,
    balance.allocatedLeave - balance.usedLeave - balance.pendingLeave
  );
}

/**
 * Ensures a user has LeaveBalance rows for every active LeaveType in the given year.
 */
export async function ensureUserBalancesForYear(
  userId,
  year = new Date().getFullYear()
) {
  const activeTypes = await LeaveType.find({ status: "active" }).sort({
    name: 1,
  });
  const existing = await LeaveBalance.find({ userId, year });
  const existingTypeIds = new Set(
    existing.map((b) => b.leaveTypeId.toString())
  );

  const missingDocs = [];
  for (const lt of activeTypes) {
    if (!existingTypeIds.has(lt._id.toString())) {
      missingDocs.push({
        userId,
        leaveTypeId: lt._id,
        year,
        allocatedLeave: lt.annualAllowance,
        usedLeave: 0,
        pendingLeave: 0,
        availableLeave: lt.annualAllowance,
      });
    }
  }

  if (missingDocs.length > 0) {
    await LeaveBalance.insertMany(missingDocs, { ordered: false }).catch(
      () => {}
    );
  }

  return await LeaveBalance.find({ userId, year })
    .populate("leaveTypeId", "name annualAllowance isPaid requiresDocument status")
    .sort({ createdAt: 1 });
}

export async function getOrCreateBalanceDoc(userId, leaveTypeId, year) {
  await ensureUserBalancesForYear(userId, year);
  return await LeaveBalance.findOne({ userId, leaveTypeId, year });
}

/**
 * On submit: increases pendingLeave by totalDays and recalculates availableLeave.
 */
export async function addPendingBalance(userId, leaveTypeId, year, totalDays) {
  const balance = await getOrCreateBalanceDoc(userId, leaveTypeId, year);
  if (!balance) return null;
  balance.pendingLeave = Number((balance.pendingLeave + totalDays).toFixed(2));
  recalcAvailable(balance);
  await balance.save();
  return balance;
}

/**
 * On reject or cancel while pending: releases pendingLeave and recalculates availableLeave.
 */
export async function releasePendingBalance(
  userId,
  leaveTypeId,
  year,
  totalDays
) {
  const balance = await LeaveBalance.findOne({ userId, leaveTypeId, year });
  if (!balance) return null;
  balance.pendingLeave = Math.max(
    0,
    Number((balance.pendingLeave - totalDays).toFixed(2))
  );
  recalcAvailable(balance);
  await balance.save();
  return balance;
}

/**
 * On final HR approval: moves totalDays from pendingLeave to usedLeave and recalculates availableLeave.
 */
export async function commitPendingToUsed(
  userId,
  leaveTypeId,
  year,
  totalDays
) {
  const balance = await getOrCreateBalanceDoc(userId, leaveTypeId, year);
  if (!balance) return null;
  balance.pendingLeave = Math.max(
    0,
    Number((balance.pendingLeave - totalDays).toFixed(2))
  );
  balance.usedLeave = Number((balance.usedLeave + totalDays).toFixed(2));
  recalcAvailable(balance);
  await balance.save();
  return balance;
}

/**
 * On HR cancellation of an already approved leave: restores usedLeave and recalculates availableLeave.
 */
export async function restoreUsedBalance(userId, leaveTypeId, year, totalDays) {
  const balance = await LeaveBalance.findOne({ userId, leaveTypeId, year });
  if (!balance) return null;
  balance.usedLeave = Math.max(
    0,
    Number((balance.usedLeave - totalDays).toFixed(2))
  );
  recalcAvailable(balance);
  await balance.save();
  return balance;
}

/**
 * When HR updates a LeaveType's annualAllowance, updates current-year LeaveBalance allocations.
 */
export async function recalculateBalancesForLeaveType(
  leaveTypeId,
  newAllowance,
  year = new Date().getFullYear()
) {
  const balances = await LeaveBalance.find({ leaveTypeId, year });
  for (const bal of balances) {
    bal.allocatedLeave = newAllowance;
    recalcAvailable(bal);
    await bal.save();
  }
}
