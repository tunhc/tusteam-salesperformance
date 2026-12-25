// The starting uplift factors, read out of supabase_uplift_factors.sql, for the tests that need factors: {id, type, discount} as DealCalc.factors() returns them.
import { readFileSync } from 'node:fs';
const [, type, discount] = readFileSync(new URL('../supabase_uplift_factors.sql', import.meta.url), 'utf8').match(/^select '(\{.*?\})', '(\{.*?\})', 'start'$/m);
export const UPLIFT = {id: 1, type: JSON.parse(type), discount: JSON.parse(discount)};
