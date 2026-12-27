// Общее для экрана и потока cutout.worker.ts: здесь ничего лишнего не подключаем, поток должен быть маленьким.
export const MODEL_SIDE = 320;
export type CutReply = { mask: Float32Array } | { fail: 'net' | 'run' };
