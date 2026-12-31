// Отдельный поток: модель считается 2 секунды и дольше, экран в это время не замирает. После ответа поток закрывают, память освобождается.
import * as ort from 'onnxruntime-web/wasm';
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import modelUrl from '../assets/u2netp.onnx?url';
import { MODEL_SIDE, type CutReply } from './cutoutModel';

const load = async (url: string) => {
  const r = await fetch(url);
  // после выкладки новой версии старый адрес отдает страницу приложения, а не файл
  if (!r.ok || r.headers.get('content-type')?.includes('text/html')) throw new Error('load');
  return r.arrayBuffer();
};
const reply = (m: CutReply) => postMessage(m);

onmessage = async (e: MessageEvent<Float32Array>) => {
  let files: ArrayBuffer[];
  try {
    files = await Promise.all([load(wasmUrl), load(modelUrl)]);
  } catch {
    return reply({ fail: 'net' });
  }
  try {
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmBinary = files[0];
    const session = await ort.InferenceSession.create(files[1], { executionProviders: ['wasm'] });
    const out = await session.run({ [session.inputNames[0]]: new ort.Tensor('float32', e.data, [1, 3, MODEL_SIDE, MODEL_SIDE]) });
    reply({ mask: Float32Array.from(out[session.outputNames[0]].data as Float32Array) });
  } catch {
    reply({ fail: 'run' });
  }
};
