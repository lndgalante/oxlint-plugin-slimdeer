// The review page's script (review-page.js): each function here goes into the page as its source text,
// with size(), smaller() and count() from text.js, so the page's numbers read as the terminal's. So
// each may call only those three and the others here. The first five are pure, for the tests to run
// them without a browser, and the page's first state is written with them.
import { count, size, smaller } from "./text.js";

/**
 * The commands that shrink the images ticked in `on` (every copy of each), biggest saving first: one
 * per target, its first image's first, each kept under data.limit characters where one path allows;
 * and " in PowerShell" when one of them needs it, as the terminal's commands say (all then run in
 * PowerShell, so they paste in one go).
 */
export function commands(data, on) {
  const chosen = data.images.filter((_, i) => on[i]);
  if (chosen.length === 0) return { lines: [], shell: "" };
  const powershell = chosen.some((image) => image.powershell);
  const runner = powershell ? data.powershell : data.plain;
  const lines = [];
  for (const suffix of new Set(chosen.map((image) => image.suffix))) {
    let line = runner;
    for (const arg of chosen.filter((image) => image.suffix === suffix).flatMap((image) => image.args)) {
      if (line !== runner && line.length + 1 + arg.length + suffix.length > data.limit) {
        lines.push(line + suffix);
        line = runner;
      }
      line += ` ${arg}`;
    }
    lines.push(line + suffix);
  }
  return { lines, shell: powershell ? " in PowerShell" : "" };
}

/**
 * Follow-up commands for unticked images: a --review at quality 90 to inspect higher quality,
 * and a JSON "exclude" snippet to keep them as they are in the lint rule.
 */
export function unticked(data, on) {
  const skipped = data.images.filter((_, i) => !on[i]);
  if (skipped.length === 0) return { count: 0, review: "", exclude: "" };
  const total = skipped.reduce((sum, image) => sum + image.count, 0);
  const powershell = skipped.some((image) => image.powershell);
  const runner = powershell ? data.powershell : data.plain;
  const args = skipped.flatMap((image) => image.args);
  const paths = skipped.flatMap((image) => image.paths);
  const tail = `${data.format ? ` --format ${data.format}` : ""} --target 90`;
  return { count: total, review: `${runner} --review ${args.join(" ")}${tail}`, exclude: `"exclude": ${JSON.stringify(paths)}` };
}

/**
 * What the ticked images add up to, every copy counted: "could save", as the terminal's "could be",
 * since a bare "smaller" reads as done and nothing has changed yet; on a page of copies, as data.name
 * ("WebP", "AVIF"); with one card, its tick is all there is to count.
 */
export function tally(data, on) {
  const chosen = data.images.filter((_, i) => on[i]);
  const all = data.images.reduce((sum, image) => sum + image.count, 0);
  const one = data.images.length === 1;
  if (chosen.length === 0) return one ? "Not ticked." : `None of the ${count(all, "image")} ticked.`;
  const ticked = chosen.reduce((sum, image) => sum + image.count, 0);
  const original = chosen.reduce((sum, image) => sum + image.original, 0);
  const compressed = chosen.reduce((sum, image) => sum + image.compressed, 0);
  const lead = one ? "Ticked" : `${ticked} of ${count(all, "image")} ticked`;
  const as = data.name ? `as ${data.name}, ` : "";
  return unbroken(`${lead}: ${as}could save ${size(original - compressed)} (${size(original)} → ${size(compressed)}, ${smaller(original, compressed)}% smaller)`);
}

/**
 * The words before the command for `ticked` images in `lines` commands, and before the folder it runs
 * in when there's one to run: on a page of copies (data.name), its command writes new files and leaves
 * the images as they are; on a page of one image, whose tally reads "Not ticked.", they speak of it.
 */
export function instruction(data, ticked, lines, shell) {
  const [verb, does] = data.name ? ["write", "writes"] : ["shrink", "shrinks"];
  if (ticked === 0 && data.images.length === 1) return `Tick the image to ${verb} it, and the command that ${does} it appears here.`;
  if (ticked === 0) return `Tick the images to ${verb}, and the command that ${does} them appears here.`;
  const what = lines > 1 ? `these ${lines} commands` : "this";
  if (data.name) return `To write ${ticked === 1 ? "it" : "them"}, run ${what}${shell}`;
  return `To shrink ${ticked === 1 ? "it" : "them"} in place (lossy, so commit first), run ${what}${shell}`;
}

/** `text` with each size's number and unit joined by a no-break space, so no line breaks between them. */
export function unbroken(text) {
  return text.replace(/(\d) (?=[kMG]?B\b)/g, "$1\u00A0");
}

/** The page's controls: the ticks, the bar, the views, and each image's comparison. */
export function start() {
  const data = JSON.parse(document.getElementById("data").textContent);
  const on = data.images.map(() => true);
  const cards = [...document.querySelectorAll(".image")];
  const ticks = cards.map((card) => card.querySelector(".pick input"));
  const all = document.getElementById("all");
  const low = document.getElementById("low");
  const command = document.getElementById("command");
  const status = document.getElementById("status");
  const bar = document.querySelector(".bar");
  const lows = data.images.flatMap((image, i) => (image.low ? [i] : []));
  let lines = [];
  const update = () => {
    // what Copy said ("The command is selected") was about the commands before this change
    status.textContent = "";
    status.classList.toggle("hidden", true);
    const ticked = data.images.reduce((sum, image, i) => sum + (on[i] ? image.count : 0), 0);
    const picked = on.filter(Boolean).length;
    if (all) {
      all.checked = picked === on.length;
      all.indeterminate = picked > 0 && picked < on.length;
      low.disabled = !lows.some((i) => on[i]);
    }
    const result = commands(data, on);
    lines = result.lines;
    document.getElementById("tally").textContent = tally(data, on);
    document.getElementById("say").textContent = instruction(data, ticked, lines.length, result.shell);
    command.textContent = lines.join("\n");
    bar.classList.toggle("empty", picked === 0);
    document.getElementById("copy").disabled = picked === 0;
    cards.forEach((card, i) => {
      card.classList.toggle("off", !on[i]);
      ticks[i].checked = on[i];
    });
    const skipped = unticked(data, on);
    const box = document.getElementById("skipped");
    box.classList.toggle("hidden", skipped.count === 0);
    if (skipped.count > 0) {
      document.getElementById("skipped-summary").textContent = `Unticked (${count(skipped.count, "image")}): try quality 90 or exclude`;
      document.getElementById("retry").textContent = skipped.review;
      document.getElementById("exclude").textContent = skipped.exclude;
    }
  };
  ticks.forEach((tick, i) => tick.addEventListener("change", () => {
    on[i] = tick.checked;
    update();
  }));
  all?.addEventListener("change", () => {
    on.fill(all.checked);
    update();
  });
  low?.addEventListener("click", () => {
    for (const i of lows) on[i] = false;
    update();
  });
  document.getElementById("copy").addEventListener("click", () => copy(lines, command));
  // the cards below quality 80, the rest hidden but still ticked; from the start too, should a
  // browser keep a radio checked across a reload all the same
  const filter = () => document.getElementById("main").classList.toggle("only-low", document.querySelector("input[name=show]:checked")?.value === "low");
  for (const radio of document.querySelectorAll("input[name=show]")) radio.addEventListener("change", filter);
  filter();
  // the background behind transparent pixels, kept for the next page where the browser lets it
  const background = (value) => {
    document.body.dataset.bg = value;
    for (const radio of document.querySelectorAll("input[name=bg]")) radio.checked = radio.value === value;
  };
  for (const radio of document.querySelectorAll("input[name=bg]")) {
    radio.addEventListener("change", () => {
      background(radio.value);
      try {
        localStorage.setItem("slimdeer-review-bg", radio.value);
      } catch {
        // a file:// page may have no storage: the choice lasts as long as the page
      }
    });
  }
  try {
    const kept = localStorage.getItem("slimdeer-review-bg");
    if (["white", "black"].includes(kept) && document.querySelector("input[name=bg]")) background(kept);
  } catch {
    // no storage: the checks
  }
  // on a phone the notes would fill the first screen: there they start closed
  const about = document.getElementById("about");
  const narrow = matchMedia("(max-width: 640px)");
  const fold = () => {
    about.open = !narrow.matches;
  };
  fold();
  narrow.addEventListener("change", fold);
  // keyboard focus scrolls above the bar, never under it: the stylesheet pads for it while it's stuck
  new ResizeObserver(() => document.documentElement.style.setProperty("--bar", `${bar.offsetHeight}px`)).observe(bar);
  cards.forEach(viewer);
  update();
}

/**
 * One comparison: the "after" image over the "before" one, cut at the divider, which a pointer drags
 * (anywhere when the image fits, by its grip when zoomed, where a drag pans) and the range input
 * moves from the keyboard. Zoomed, the divider stays where it is on screen as the image pans under it.
 */
export function viewer(card) {
  const figure = card.querySelector(".compare");
  const view = figure.querySelector(".view");
  const pan = view.querySelector(".pan");
  const before = view.querySelector(".before");
  const slider = view.querySelector(".slider");
  let split = 0.5;
  const place = () => {
    const width = pan.clientWidth;
    view.style.setProperty("--d", `${split * width}px`);
    view.style.setProperty("--x", `${pan.scrollLeft + split * width}px`);
  };
  const move = (x) => {
    split = Math.min(1, Math.max(0, x));
    const percent = Math.round(split * 100);
    slider.value = String(percent);
    slider.setAttribute("aria-valuetext", `${percent}%`);
    place();
  };
  slider.addEventListener("input", () => move(Number(slider.value) / 100));
  pan.addEventListener("scroll", place, { passive: true });
  new ResizeObserver(place).observe(view);
  // a photo turned by its EXIF data shows turned: its box takes the shape the browser gives it
  const orient = () => {
    const { naturalWidth: w, naturalHeight: h } = before;
    if (w && h && w * Number(before.getAttribute("height")) !== h * Number(before.getAttribute("width"))) {
      figure.style.setProperty("--w", String(w));
      figure.style.setProperty("--h", String(h));
    }
  };
  if (before.complete) orient();
  else before.addEventListener("load", orient);
  view.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    const zoomed = figure.classList.contains("zoomed");
    if (zoomed && !event.target.closest(".divider")) {
      // a finger pans the way it scrolls; a mouse drags the image
      if (event.pointerType !== "mouse") return;
      const start = { x: event.clientX, y: event.clientY, left: pan.scrollLeft, top: pan.scrollTop };
      follow(view, event, "panning", (next) => {
        pan.scrollLeft = start.left - (next.clientX - start.x);
        pan.scrollTop = start.top - (next.clientY - start.y);
      });
      return;
    }
    const slide = (next) => {
      const box = pan.getBoundingClientRect();
      move((next.clientX - box.left) / pan.clientWidth);
    };
    if (event.pointerType !== "mouse" && !event.target.closest(".divider")) {
      // a finger that moves sideways slides the divider; one that moves up or down scrolls the page
      const from = { x: event.clientX, y: event.clientY };
      const stop = () => {
        view.removeEventListener("pointermove", decide);
        view.removeEventListener("pointerup", stop);
        view.removeEventListener("pointercancel", stop);
      };
      const decide = (next) => {
        if (next.pointerId !== event.pointerId) return;
        const dx = Math.abs(next.clientX - from.x);
        const dy = Math.abs(next.clientY - from.y);
        if (dx < 6 && dy < 6) return;
        stop();
        if (dx > dy) {
          slide(next);
          follow(view, next, "sliding", slide);
        }
      };
      view.addEventListener("pointermove", decide);
      view.addEventListener("pointerup", stop);
      view.addEventListener("pointercancel", stop);
      return;
    }
    // the arrow keys move it next; its ring is for the keyboard, where browsers take the hint
    slider.focus({ preventScroll: true, focusVisible: false });
    slide(event);
    follow(view, event, "sliding", slide);
  });
  const level = (zoom, center) => {
    figure.classList.toggle("zoomed", zoom > 0);
    figure.classList.toggle("pixels", zoom >= 2);
    figure.style.setProperty("--z", String(zoom || 1));
    pan.tabIndex = zoom > 0 ? 0 : -1;
    // the middle of the image in view; at first, its start, where a long strip begins
    pan.scrollLeft = center ? (pan.scrollWidth - pan.clientWidth) / 2 : 0;
    pan.scrollTop = center ? (pan.scrollHeight - pan.clientHeight) / 2 : 0;
    place();
  };
  const radios = [...card.querySelectorAll(".zoom input")];
  for (const radio of radios) radio.addEventListener("change", () => level(Number(radio.value), true));
  level(Number(radios.find((radio) => radio.checked).value), false);
  const peek = card.querySelector(".peek");
  const showBefore = (active) => {
    figure.classList.toggle("peeking", active);
    peek?.setAttribute("aria-pressed", String(active));
  };
  if (peek) {
    peek.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      peek.setPointerCapture(event.pointerId);
      showBefore(true);
    });
    for (const type of ["pointerup", "pointercancel", "lostpointercapture", "blur"]) peek.addEventListener(type, () => showBefore(false));
    peek.addEventListener("keydown", (event) => {
      if (event.key === " " || event.key === "Enter") {
        event.preventDefault();
        showBefore(true);
      }
    });
    peek.addEventListener("keyup", (event) => {
      if (event.key === " " || event.key === "Enter") showBefore(false);
    });
  }
  for (const control of [slider, pan]) {
    control.addEventListener("keydown", (event) => {
      if (event.key === " " || event.key === "b" || event.key === "B") {
        event.preventDefault();
        showBefore(true);
      }
    });
    control.addEventListener("keyup", (event) => {
      if (event.key === " " || event.key === "b" || event.key === "B") showBefore(false);
    });
    control.addEventListener("blur", () => showBefore(false));
  }
}

/** Calls `step` with each move of the pointer that pressed in `event`, until it lets go. */
export function follow(element, event, state, step) {
  event.preventDefault();
  element.setPointerCapture(event.pointerId);
  element.classList.add(state);
  const end = () => {
    element.classList.remove(state);
    element.removeEventListener("pointermove", step);
    element.removeEventListener("pointerup", end);
    element.removeEventListener("pointercancel", end);
  };
  element.addEventListener("pointermove", step);
  element.addEventListener("pointerup", end);
  element.addEventListener("pointercancel", end);
}

/**
 * On an AVIF page, each "after" the browser can't show (Safari before 16.4 has no AVIF) gives way to
 * `sentence`; an image that failed before this script ran has no error left to send, so its state is
 * looked at too. The page's policy runs no inline handler: the listener is added here.
 */
export function unshown(sentence) {
  for (const image of document.querySelectorAll("img.after")) {
    const say = () => {
      // the after half stays covered, so the original never passes for the copy; the sentence goes
      // under the picture, where it fits at any size and zoom
      const cover = document.createElement("div");
      cover.className = "after unshown";
      const note = document.createElement("p");
      note.className = "unshown-note";
      note.textContent = sentence;
      image.closest(".compare").append(note);
      image.replaceWith(cover);
    };
    if (image.complete && image.naturalWidth === 0) say();
    else image.addEventListener("error", say);
  }
}

/** Copies the commands in `lines`, or failing that, selects them in `shown` for the reader to copy. */
export function copy(lines, shown) {
  const text = lines.join("\n");
  // one command or several, as the bar counts them (a quoted path may hold a line break)
  const several = lines.length > 1;
  const button = document.getElementById("copy");
  const status = document.getElementById("status");
  const done = (copied) => {
    if (!copied) getSelection().selectAllChildren(shown);
    button.textContent = copied ? "Copied" : "Copy";
    status.textContent = copied ? `Copied the ${several ? "commands" : "command"}.` : `Couldn't copy. The ${several ? "commands are" : "command is"} selected: press Ctrl+C (⌘C on a Mac).`;
    // the button says it copied; that it didn't, and what to press, everyone needs to read
    status.classList.toggle("hidden", copied);
    setTimeout(() => {
      button.textContent = "Copy";
    }, 2000);
  };
  // file:// pages may get no clipboard: an old way works in more of them
  const fallback = () => {
    const area = document.createElement("textarea");
    area.value = text;
    area.className = "offscreen";
    document.body.append(area);
    area.select();
    let copied = false;
    try {
      copied = document.execCommand("copy");
    } catch {
      copied = false;
    }
    area.remove();
    done(copied);
  };
  if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(() => done(true), fallback);
  else fallback();
}
