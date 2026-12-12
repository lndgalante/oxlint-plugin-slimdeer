/// <reference types="node" />
import type { Buffer } from "node:buffer";

/**
 * oxlint-plugin-slimdeer/api: the command's shrink for PNG and JPEG bytes in memory (docs/api.md).
 * New in 0.6.10.
 */

export interface CompressOptions {
  /** The SSIMULACRA2 score to keep, 0-100, or "auto" (about TinyPNG's quality, never below 70). Default "auto". */
  target?: "auto" | number;
  /** Add slimdeer's mark, so the lint rule never measures the file again, as the command does. Default true. */
  mark?: boolean;
}

export interface CompressResult {
  /**
   * The file: slimdeer's shrink on a "hit", "lossless" or "exact"; on a "miss", the best file the engine
   * found, which scores below the target; on "original" and "marked", the input itself.
   */
  output: Buffer;
  /** The input's format, and the output's. */
  type: "png" | "jpeg";
  /**
   * - "hit": smaller, and scores at least the target;
   * - "lossless" or "exact": smaller, every pixel kept;
   * - "miss": no smaller file reaches the target; `output` is the best one, below it;
   * - "original": slimdeer can't make the file smaller;
   * - "marked": the input is slimdeer's own output, which another lossy pass would only make worse.
   */
  outcome: "hit" | "lossless" | "exact" | "miss" | "original" | "marked";
  /** SSIMULACRA2 of `output` against the input, 0-100 (100 when every pixel is kept). */
  score: number;
  /** The input's size in bytes. */
  original: number;
  /** `output`'s size in bytes. */
  compressed: number;
}

/**
 * Compresses a PNG or JPEG as the command would, on one engine shared by every call in the process.
 * Rejects with a TypeError for arguments it can't take, and an Error for an image slimdeer turns down
 * (a CMYK JPEG, say) or fails on; `known` names a known bug of the engine ("flat" or "fade").
 */
export function compress(input: Uint8Array, options?: CompressOptions): Promise<CompressResult>;

/** Whether the bytes carry slimdeer's mark for their current length. Same-length edits can retain it. */
export function marked(bytes: Uint8Array): boolean;

/** Stops the worker and rejects active and queued calls. A later compress() starts another. */
export function close(): Promise<void>;
