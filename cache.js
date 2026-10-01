const DASHBOARD_CACHE_KEY = 'topCollectorsDashboardCacheV6';
const DASHBOARD_CACHE_TTL = 24 * 60 * 60 * 1000;

function dashboardCacheKey(config) {
  return JSON.stringify({
    selection: sheetName(selectedPeriod.anchor),
    period: selectedPeriod.live?'all':activePeriodType(),
    sheetUrl: config.sheetUrl || '',
    wholesaleSheetUrl: config.wholesaleSheetUrl || '',
    nameCol: config.nameCol || '',
    statusCol: config.statusCol || '',
    grindCol: config.grindCol || '',
    wholesaleNameCol: config.wholesaleNameCol || '',
    wholesaleQtyCol: config.wholesaleQtyCol || '',
    fbsTypeCol: config.fbsTypeCol ?? 3
  });
}

function saveDashboardData(data) {
  try {
    localStorage.setItem(DASHBOARD_CACHE_KEY, JSON.stringify({
      key: dashboardCacheKey(state.config),
      savedAt: Date.now(),
      data
    }));
  } catch {
    // The dashboard must keep working when storage is unavailable/full.
  }
}

function loadDashboardData() {
  try {
    const cached = JSON.parse(localStorage.getItem(DASHBOARD_CACHE_KEY) || 'null');

    if (!cached || cached.key !== dashboardCacheKey(state.config) || !cached.data) {
      return null;
    }

    const age = Date.now() - Number(cached.savedAt || 0);
    if (age < 0 || age > DASHBOARD_CACHE_TTL) return null;

    return {
      data: cached.data,
      savedAt: Number(cached.savedAt || 0)
    };
  } catch {
    return null;
  }
}

function clearDashboardDataCache() {
  try {
    localStorage.removeItem(DASHBOARD_CACHE_KEY);
  } catch {
    // Ignore storage errors.
  }
}

function cacheAgeLabel(savedAt) {
  const minutes = Math.floor(Math.max(0, Date.now() - savedAt) / 60000);
  if (minutes < 1) return 'только что';
  if (minutes < 60) return `${minutes} мин. назад`;
  return `${Math.floor(minutes / 60)} ч. назад`;
}

