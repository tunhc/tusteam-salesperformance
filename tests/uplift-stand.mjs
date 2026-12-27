// A stand-in for DealCalc.formula() in the tests that are not about the formula itself: the same shape, with a simple invented rule in place of the engine, so that the units can be
// checked by hand: units a day × days × a factor for the discount × one for the deal type. The real engine is tested in uplift-engine.test.mjs and uplift-formula.test.mjs.
export function stand(type, discount){
  const predict = (model, {kind, off}) => {
    const step = Object.keys(discount).map(Number).filter(from => off >= from / 100 - 1e-9).reduce((a, b) => Math.max(a, b)), less = off > 0 ? discount[step] : 1;
    return {uplift: less * type[kind], discount: less, other: type[kind], low: null, high: null, parts: {type: type[kind], discount: less, level: 1, days: 1, trend: 1, sale: 1, pl: 1, sku: 1}, n: 0, deep: false};
  };
  return {model: {}, about: {id: 1}, prime: [], engine: {KIND: Object.fromEntries(Object.keys(type).map(t => [t, t])), usable: () => true, saleShare: () => ({prime: 0, bfcm: 0}), predict}};
}
export const TYPE = {'Price Discount': 1, Coupon: 1.15, VPC: 1.15, 'VM Deal': 1.2, PED: 1.2, 'Best Deal': 1.25, 'Lightning Deal': 1.5}, DISCOUNT = {0: 1.05, 10: 1.1, 20: 1.3, 30: 1.5, 40: 2.5};
export const UPLIFT = stand(TYPE, DISCOUNT);
