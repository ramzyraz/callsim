export type FaultAction =
  | { type: 'status'; status: number; body?: string }
  | { type: 'drop' }
  | { type: 'delay'; ms: number }
  | { type: 'duplicate' };

export interface FaultMatch {
  label?: string | RegExp;
  urlIncludes?: string;
}

export interface FaultRule {
  match?: FaultMatch;
  action: FaultAction;
  remaining?: number;
  probability?: number;
  hits: number;
}

export interface FaultInput {
  match?: FaultMatch;
  action: FaultAction;
  times?: number;
  probability?: number;
}
