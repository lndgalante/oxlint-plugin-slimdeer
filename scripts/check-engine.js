import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ENGINE } from "../src/cache.js";
import { manifest, shipped } from "./engine/manifest.js";

const recorded = JSON.parse(readFileSync(join(shipped, "provenance.json"), "utf8"));
const current = manifest(shipped);
assert.deepEqual(current, recorded, "engine inputs or outputs changed, review and rebuild with node scripts/build-engine.js --install");
assert.equal(ENGINE, current.outputIdentity, "cache must name the shipped engine");
for (const [name, hash] of Object.entries(current.files)) console.log(hash + "  " + name);
console.log("Verified engine sources, binaries, imports, exports and cache identity " + ENGINE + ".");
