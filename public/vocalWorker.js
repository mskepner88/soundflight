import { processVoice } from './vocalFx.js';

self.onmessage = ({ data: { samples, rate, key, mode } }) => {
  const result = processVoice(samples, rate, key, mode);
  self.postMessage(result, [result.buffer]);
};
