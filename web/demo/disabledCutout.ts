export type CutFail='net'|'run'|'empty';
export class CutError extends Error { constructor(public kind: CutFail) { super(kind); } }
export const cutFailText: Record<CutFail,string>={net:'Not available in demo',run:'Not available in demo',empty:'Not available in demo'};
export async function buildMask(_photo:string):Promise<string>{throw new CutError('run');}
