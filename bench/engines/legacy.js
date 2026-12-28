// Adapt the original wasm-bindgen API (also implemented by the two pilot
// engines) to the current plugin. This file only runs in benchmark copies.
import { FLOOR } from "./cache.js";
import { readFileSync } from "node:fs";
import { compress, compress_avif, compress_jpeg, compress_webp, initSync } from "../engine/slimdeer_wasm.js";

export function compile() {
  return new WebAssembly.Module(readFileSync(new URL("../engine/slimdeer_wasm_bg.wasm", import.meta.url)));
}

export function instantiate(module) {
  initSync({ module });
  const encoders = { png: compress, jpeg: compress_jpeg, webp: compress_webp, avif: compress_avif };
  function run(input, target, format) {
    const result = encoders[format](input, target);
    try {
      return { ...JSON.parse(result.report), output: result[format] };
    } finally {
      result.free();
    }
  }
  return (input, target, format) => {
    const result = run(input, target, format);
    // Reproduce the pre-Blood plugin's retry at the automatic floor.
    if (target === undefined && result.outcome === "hit" && Math.round(result.score) < FLOOR) {
      const retry = run(input, FLOOR, format);
      return retry.outcome === "hit" && Math.round(retry.score) < FLOOR ? { ...retry, outcome: "miss" } : retry;
    }
    return result;
  };
}
