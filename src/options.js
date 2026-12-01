// The rule's options (docs/rules/compressible-image.md, index.d.ts): its name, their defaults, the
// schema the linter checks them by, and what each one the command shares with the rule must be, so
// the lint, --check --config and the command's own options take the same values.
export const RULE = "slimdeer/compressible-image";

// Lighthouse flags an image from 4 KiB of savings; 10% keeps already-tight files quiet.
export const THRESHOLDS = { minSavedBytes: 4096, minSavedPercent: 10 };
export const DEFAULTS = { ...THRESHOLDS, target: "auto", measure: "auto", scan: "project", unreferenced: "summary", exclude: [] };

export const SCHEMA = [
  {
    type: "object",
    properties: {
      minSavedBytes: { type: "integer", minimum: 0 },
      minSavedPercent: { type: "number", minimum: 0, maximum: 100 },
      target: { anyOf: [{ const: "auto" }, { type: "number", minimum: 0, maximum: 100 }] },
      measure: { enum: ["auto", "always", "never"] },
      scan: { enum: ["project", "referenced"] },
      unreferenced: { enum: ["summary", "flag", "error"] },
      exclude: { type: "array", items: { type: "string", minLength: 1 } },
    },
    additionalProperties: false,
  },
];

const score = (value) => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100;

// The options a config file and the command's flags can set, as SCHEMA has them, with how a line says
// what each must be
const SHAPES = {
  target: [(value) => value === "auto" || score(value), `"auto" or a number from 0 to 100`],
  minSavedBytes: [(value) => Number.isSafeInteger(value) && value >= 0, "a nonnegative integer"],
  minSavedPercent: [score, "a number from 0 to 100"],
  exclude: [(value) => Array.isArray(value) && value.every((item) => typeof item === "string" && item.length > 0), "an array of non-empty strings"],
};

/** Whether `value` is one the rule takes for its option `name`. */
export function valid(name, value) {
  return SHAPES[name][0](value);
}

/** What the rule's option `name` must be, after "must be". */
export function must(name) {
  return SHAPES[name][1];
}
