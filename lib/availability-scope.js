function resolveAvailabilitySource(currentAllocations, habitualAllocations, previousAllocations) {
  if (habitualAllocations.length) return { allocations: habitualAllocations, source: "habitual" };
  if (currentAllocations.length) return { allocations: currentAllocations, source: "delivery" };
  if (previousAllocations.length) return { allocations: previousAllocations, source: "previous" };
  return { allocations: [], source: "general" };
}

module.exports = { resolveAvailabilitySource };
