/**
 * Computes clean Dashboard summary stats and per-person active box counts.
 */
export function computeDashboardStats(activeStock = [], people = [], installedCount = 0) {
  const byPersonMap = new Map();

  for (const item of activeStock) {
    const name = (item.assignedTo || 'Unassigned').trim();
    const role = (item.role || '').trim() || 'Technician';

    if (!byPersonMap.has(name)) {
      byPersonMap.set(name, {
        name,
        role,
        totalBoxes: 0,
      });
    }

    byPersonMap.get(name).totalBoxes += 1;
  }

  const byPerson = Array.from(byPersonMap.values()).sort((a, b) => b.totalBoxes - a.totalBoxes);

  return {
    totalActive: activeStock.length,
    totalInstalled: installedCount,
    totalPeople: people.length,
    byPerson,
  };
}
