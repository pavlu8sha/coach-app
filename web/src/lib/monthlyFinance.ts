// Shapes used by the monthly subscription screen and player card. No UI or data loading.
export type ClosureKind = 'discount' | 'forgiven' | 'paid_elsewhere';

export interface MonthlyPlayer { id: string; full_name: string }
export interface MonthlyPrice { group_id: string | null; amount: number; valid_from: string; valid_to: string | null }
export interface MonthlySubscription { player_id: string; discount: boolean; written_off: boolean; closed_kind?: ClosureKind | null; closed_reason?: string | null }
