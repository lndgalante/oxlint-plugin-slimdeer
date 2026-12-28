// Reopen the final compressed bytes in a fresh codec instance. No imports
// from the search and no reuse of the search's palette or candidate scores.
import { readFileSync } from "node:fs";

export function verifier() {
  const module = new WebAssembly.Module(readFileSync(new URL("../../engine/codecs.wasm", import.meta.url)));
  const c = new WebAssembly.Instance(module).exports;
  const view = (at, length) => new Uint8Array(c.memory.buffer, at >>> 0, length);
  function check(value) {
    if (c.error_len()) throw new Error(new TextDecoder().decode(view(c.error(), c.error_len())));
    return value;
  }
  function open(bytes) {
    view(c.input(bytes.length), bytes.length).set(bytes);
    return check(c.decode(0));
  }
  function verify(bytes, output) {
    try {
      open(bytes);
      view(c.verification_buffer(output.length), output.length).set(output);
      return check(c.verify(output.length));
    } finally {
      c.reset();
    }
  }
  function pixels(png) {
    try {
      open(png);
      return view(c.pixels(), c.count() * 4).slice();
    } finally {
      c.reset();
    }
  }
  return { verify, pixels };
}
