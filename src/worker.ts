import { counts, pack } from './engine';
import { buffers, compress, decodeHistory } from './history';
self.onmessage = (e) => {
  let { id, d, layers, sel, deflate, history } = e.data;
  try {
    if (deflate) {
      let value = compress(deflate);
      return self.postMessage({ id, value }, { transfer: [value.buffer] });
    }
    if (history) {
      let value = decodeHistory(history);
      return self.postMessage({ id, value }, { transfer: buffers(value) });
    }
    let value = d ? pack(d) : counts(layers, sel);
    self.postMessage({ id, value });
  } catch (err) {
    self.postMessage({ id, error: String(err) });
  }
};
