import { counts, pack } from './engine';
self.onmessage = (e) => {
  let { id, d, layers, sel } = e.data;
  try {
    let value = d ? pack(d) : counts(layers, sel);
    self.postMessage({ id, value });
  } catch (err) {
    self.postMessage({ id, error: String(err) });
  }
};
