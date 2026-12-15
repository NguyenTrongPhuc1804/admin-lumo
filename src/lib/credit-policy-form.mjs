export function createCreditDraft(policy) {
  const plans = (policy.plans ?? []).map(plan => ({ ...plan, enabled: plan.enabled !== false }));
  let legacyIndex = plans.findIndex(plan => plan.productId === policy.playProductId && plan.basePlanId === policy.basePlanId);
  const legacySynthetic = legacyIndex === -1;
  if (legacySynthetic) {
    plans.unshift({ productId: policy.playProductId ?? '', basePlanId: policy.basePlanId ?? '', periodMonths: 1, monthlyCredits: policy.monthlyCredits ?? 0, enabled: true });
    legacyIndex = 0;
  }
  return { plans, legacyIndex, legacySynthetic };
}

export function buildCreditPolicyInput(policy, draft, grants, topups) {
  const validCount = value => Number.isSafeInteger(value) && value > 0;
  const validId = value => /^[a-zA-Z0-9._-]{1,128}$/.test(value);
  if (!Number.isSafeInteger(policy.revision) || policy.revision < 0) throw new Error('Phiên bản định mức không hợp lệ. Hãy tải lại.');
  for (const [key, label] of [['manual7Credits', 'Gói cấp tay 7 ngày'], ['manual30Credits', 'Gói cấp tay 30 ngày']]) {
    if (!validCount(grants[key])) throw new Error(`${label}: số lượt phải là số nguyên dương an toàn.`);
  }
  if (!Array.isArray(draft.plans)) throw new Error('Danh sách gói Google Play không hợp lệ.');
  if (!Number.isInteger(draft.legacyIndex) || !draft.plans[draft.legacyIndex]) throw new Error('Không được bỏ gói tương thích app cũ.');
  // Backend dựng lại legacy đang bán từ flat. Chỉ cần ghi thêm vào plans khi tắt bán
  // vì flat không có enabled; không được bỏ một gói thật để nhường chỗ cho dòng tổng hợp.
  const flatOnlyLegacy = draft.legacySynthetic === true && draft.plans[draft.legacyIndex].enabled !== false;
  if (draft.plans.length - (flatOnlyLegacy ? 1 : 0) > 20) {
    if (draft.legacySynthetic && !flatOnlyLegacy) throw new Error('Để tắt gói tương thích app cũ, cần một chỗ trong danh sách tối đa 20 gói. Chưa lưu thay đổi; không tự bỏ gói nào.');
    throw new Error('Chỉ được cấu hình tối đa 20 gói Google Play.');
  }
  const pairs = new Set();
  const plans = draft.plans.map((plan, index) => {
    const productId = String(plan.productId ?? '').trim();
    const basePlanId = String(plan.basePlanId ?? '').trim();
    const label = `Gói ${index + 1}`;
    if (!validId(productId) || !validId(basePlanId)) throw new Error(`${label}: mã sản phẩm và mã gói cơ bản chỉ gồm chữ, số, dấu chấm, gạch dưới hoặc gạch ngang (1–128 ký tự).`);
    if (!validCount(plan.monthlyCredits)) throw new Error(`${label}: số lượt mỗi tháng phải là số nguyên dương an toàn.`);
    if (!Number.isInteger(plan.periodMonths) || plan.periodMonths < 1 || plan.periodMonths > 12) throw new Error(`${label}: kỳ thanh toán phải từ 1 đến 12 tháng.`);
    if (index === draft.legacyIndex && plan.periodMonths !== 1) throw new Error('Gói tương thích app cũ phải có kỳ 1 tháng.');
    const pair = `${productId}/${basePlanId}`;
    if (pairs.has(pair)) throw new Error(`${label}: trùng mã sản phẩm và mã gói cơ bản.`);
    pairs.add(pair);
    return { productId, basePlanId, periodMonths: plan.periodMonths, monthlyCredits: plan.monthlyCredits, enabled: plan.enabled !== false };
  });
  const legacy = plans[draft.legacyIndex];
  const savedPlans = flatOnlyLegacy ? plans.filter((_, index) => index !== draft.legacyIndex) : plans;
  if (!Array.isArray(topups) || topups.length > 50) throw new Error('Chỉ được cấu hình tối đa 50 sản phẩm mua thêm.');
  const products = new Set();
  const cleanTopups = topups.map((product, index) => {
    const productId = String(product.productId ?? '').trim();
    const label = `Mua thêm ${index + 1}`;
    if (!validId(productId)) throw new Error(`${label}: mã sản phẩm không hợp lệ (1–128 ký tự, chữ, số, dấu chấm, gạch dưới hoặc gạch ngang).`);
    if (!validCount(product.credits)) throw new Error(`${label}: số lượt phải là số nguyên dương an toàn.`);
    if (products.has(productId) || productId === legacy.productId) throw new Error(`${label}: mã sản phẩm trùng với sản phẩm đã có.`);
    products.add(productId);
    return { productId, credits: product.credits, enabled: product.enabled !== false };
  });
  return { revision: policy.revision, manual7Credits: grants.manual7Credits, manual30Credits: grants.manual30Credits,
    monthlyCredits: legacy.monthlyCredits, playProductId: legacy.productId, basePlanId: legacy.basePlanId, plans: savedPlans, topups: cleanTopups };
}
