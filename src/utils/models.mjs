export const defaultModelFilters = Object.freeze({ query: '', tier: 'all', status: 'all', ping: 'all', sort: 'default' });

export function getModelHealth(model) {
  const status = ['success', 'failure'].includes(model.health?.status) ? model.health.status : 'untested';
  const measured = model.health?.latencyMs;
  const latencyMs = status === 'success' && Number.isFinite(measured) && measured >= 0 ? measured : null;
  const speed = latencyMs === null ? null : latencyMs < 2000 ? 'fast' : latencyMs < 5000 ? 'medium' : 'slow';
  return { status, latencyMs, speed };
}

export function summarizeModels(models) {
  const measurements = models.map((model) => getModelHealth(model).latencyMs).filter((latency) => latency !== null);
  return {
    total: models.length,
    enabled: models.filter((model) => model.enabled).length,
    recommended: models.filter((model) => model.recommended).length,
    free: models.filter((model) => model.tier === 'free').length,
    pro: models.filter((model) => model.tier === 'pro').length,
    averageLatencyMs: measurements.length ? Math.round(measurements.reduce((total, latency) => total + latency / measurements.length, 0)) : null,
  };
}

export function selectModels(models, filters) {
  const query = filters.query.trim().toLowerCase();
  const order = (model) => Number.isFinite(model.order) ? model.order : 0;
  return models.filter((model) => {
    const health = getModelHealth(model);
    return (filters.tier === 'all' || model.tier === filters.tier)
      && (filters.status === 'all' || Boolean(model.enabled) === (filters.status === 'on'))
      && (filters.ping === 'all' || health.speed === filters.ping || health.status === filters.ping)
      && (!query || [model.name, model.code, model.description, model.baseUrl].some((value) => value?.toLowerCase().includes(query)));
  }).sort((left, right) => {
    let priority = 0;
    if (filters.sort === 'recommended') priority = Number(Boolean(right.recommended)) - Number(Boolean(left.recommended));
    if (filters.sort === 'ping-asc') priority = (getModelHealth(left).latencyMs ?? Infinity) - (getModelHealth(right).latencyMs ?? Infinity);
    return priority || order(left) - order(right);
  });
}
