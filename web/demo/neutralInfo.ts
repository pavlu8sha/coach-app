// This module replaces legacy club-specific media/text/contact/payment data at
// demo build time. No account details, bank numbers, or links are included.
export const CHAMPIONSHIPS = [];
export const INDIVIDUAL = { lead: '', blocks: [], schedule: [], note: '' };
export const GOALKEEPERS = { lead: '', skills: [] };
export const EQUIPMENT = { title: 'Demo Academy', sub: '', lineup: '', bundle: { items: [] }, installment: {}, order: { steps: [] } };
export const CAMP = { title: 'Academy camp (demo)', short: '', program: { lead: '' }, hotel: { lead: '', items: [] }, price: {}, installment: { steps: [] } };
export const PRODUCTS = [];
export const SUIT_SIZES = [];
export const PAYMENT_INFO_UPDATED = '2026-12-01';
export const PAYMENT_DETAILS: {label: string; value: string; copy?: boolean}[] = [];
export const PAYMENT_RULES: {title: string; items: string[]}[] = [];
