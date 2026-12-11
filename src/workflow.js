// What the command prints inside GitHub Actions, whose runner reads a line of a step's output as a
// workflow command where it starts with :: (after any spaces) or holds ##[ anywhere (the older form),
// on stdout and stderr alike. A line here may start with a file's path or hold one: a folder named
// ::warning::x/ would annotate the run, one named ##[add-mask]x hide text in its log. guard() rewrites
// such lines as they're written: one that starts with :: gets ./ in front, which names the same path,
// and ##[ an invisible U+200B after its ##. --github's annotations are commands on purpose, and go
// past it through command(); JSON writes its [ as \u005b instead (json()), which reads back the same.
// The runner splits lines at \r as well as \n, and trims the spaces .NET does, U+0085 among them.
const LINE = /(^|\r\n?|\n)(?=(?:[^\S\r\n]|\u0085)*::)/g;
const own = new WeakMap(); // each stream guarded -> its own write

/** Makes `stream` (stdout or stderr) write no line the Actions runner would take for a workflow command. */
export function guard(stream) {
  const write = stream.write;
  own.set(stream, write);
  stream.write = function (chunk, ...rest) {
    return write.call(this, typeof chunk === "string" ? defuse(chunk) : chunk, ...rest);
  };
}

/** `text` as guard() writes it. */
export function defuse(text) {
  return text.replace(LINE, "$1./").replaceAll("##[", "##\u200B[");
}

/** Prints `line`, a workflow command meant as one (an annotation), on stdout, past guard(). */
export function command(line) {
  (own.get(process.stdout) ?? process.stdout.write).call(process.stdout, `${line}\n`);
}

/** `value` as one line of JSON, with no ##[ in it for the runner to read: JSON.parse() gives back `value`. */
export function json(value) {
  return JSON.stringify(value).replaceAll("##[", "##\\u005b");
}
