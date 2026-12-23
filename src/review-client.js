// The review page's script (review-page.js): each function here goes into the page as its source text,
// with size(), smaller() and count() from text.js, so the page's numbers read as the terminal's. So
// each may call only those three and the others here. The first five are pure, for the tests to run
// them without a browser, and the page's first state is written with them.
import { count, looks, size, smaller } from "./text.js";

/**
 * The commands that shrink the images ticked in `on` (every copy of each), biggest saving first: one
 * per target, its first image's first, each kept under data.limit characters where one path allows;
 * and " in PowerShell" when one of them needs it, as the terminal's commands say (all then run in
 * PowerShell, so they paste in one go).
 */
export function commands(data, on) {
  const chosen = data.images.filter((image, i) => on[i] && !image.done);
  if (chosen.length === 0) return { lines: [], shell: "" };
  const powershell = chosen.some((image) => image.powershell);
  const runner = powershell ? data.powershell : data.plain;
  const lines = [];
  for (const suffix of new Set(chosen.map((image) => image.suffix))) {
    let args = "";
    let ids = "";
    for (const image of chosen) {
      if (image.suffix !== suffix) continue;
      for (const [i, arg] of image.args.entries()) {
        const id = image.proofs?.[i];
        const add = id ? (ids ? "." : " --reviewed ") + id : "";
        if (args && runner.length + ids.length + add.length + args.length + 1 + arg.length + suffix.length > data.limit) {
          lines.push(runner + ids + args + suffix);
          args = "";
          ids = "";
        }
        if (id) ids += (ids ? "." : " --reviewed ") + id;
        args += ` ${arg}`;
      }
    }
    lines.push(runner + ids + args + suffix);
  }
  return { lines, shell: powershell ? " in PowerShell" : "" };
}

/**
 * Follow-up commands for unticked images: a --review at quality 90 (when below 90, split at limit),
 * a root-relative JSON "exclude" snippet, and CLI --exclude flags.
 */
export function unticked(data, on) {
  const skipped = data.images.filter((image, i) => !on[i] && !image.done);
  if (skipped.length === 0) return { count: 0, review: "", exclude: "", flags: "" };
  const total = skipped.reduce((sum, image) => sum + image.count, 0);
  const paths = [...new Set(skipped.flatMap((image) => image.excludes ?? image.paths))];
  const flags = [...new Set(skipped.flatMap((image) => image.excludeFlags ?? []))].join(" ");
  const raisable = skipped.filter((image) => image.canRaise !== false);
  let review = "";
  if (raisable.length > 0) {
    const powershell = raisable.some((image) => image.powershell) || Boolean(data.reviewPowerShell);
    const runner = powershell ? data.powershell : data.plain;
    const prefix = `${runner} --review${data.reviewOptions ? ` ${data.reviewOptions}` : ""}`;
    const tail = `${data.format ? ` --format ${data.format}` : ""} --target 90`;
    const lines = [];
    let line = prefix;
    for (const arg of raisable.flatMap((image) => image.args)) {
      if (line !== prefix && line.length + 1 + arg.length + tail.length > data.limit) {
        lines.push(line + tail);
        line = prefix;
      }
      line += ` ${arg}`;
    }
    lines.push(line + tail);
    review = lines.join("\n");
  }
  return { count: total, review, exclude: `"exclude": ${JSON.stringify(paths)}`, flags };
}

/**
 * What the page's heading and the line under it say of the images: those still to shrink, or once each
 * is done, what shrinking them saved. A copy leaves its image as it was, so a page of copies speaks of
 * them all throughout.
 */
export function heading(data) {
  const left = data.images.filter((image) => data.name || !image.done);
  const images = left.length ? left : data.images;
  const files = images.reduce((sum, image) => sum + image.count, 0);
  const original = images.reduce((sum, image) => sum + image.original, 0);
  const compressed = images.reduce((sum, image) => sum + image.compressed, 0);
  const verb = left.length ? "could be" : files === 1 ? "is" : "are";
  return {
    title: unbroken(`${data.name ? `as ${data.name}, ` : ""}${count(files, "image")} ${verb} ${size(original - compressed)} smaller`),
    sum: unbroken(`${size(original)} → ${size(compressed)}, ${smaller(original, compressed)}% smaller`),
  };
}

/** What a page that shrinks images says it did to the files. */
export function changes(data) {
  const files = data.images.reduce((sum, image) => sum + (image.done ? image.count : image.wrote ?? 0), 0);
  return `Nothing was uploaded, and ${files ? `this page shrank ${count(files, "image file")} in place` : "no image file was changed"}.`;
}

/**
 * What the ticked images add up to, every copy counted: "could save", as the terminal's "could be",
 * since a bare "smaller" reads as done and nothing has changed yet; on a page of copies, as data.name
 * ("WebP", "AVIF"); with one card, its tick is all there is to count.
 */
export function tally(data, on) {
  const remaining = data.images.filter((image) => !image.done);
  const chosen = data.images.filter((image, i) => on[i] && !image.done);
  const all = remaining.reduce((sum, image) => sum + image.count, 0);
  if (remaining.length === 0) {
    const totalDone = data.images.reduce((sum, image) => sum + image.count, 0);
    if (data.name) return `Wrote ${count(totalDone, `${data.name} file`)}.`;
    return totalDone === 1 ? "Shrunk in place." : `All ${count(totalDone, "image")} shrunk in place.`;
  }
  const one = data.images.length === 1;
  if (chosen.length === 0) {
    if (one) return "Not ticked.";
    if (all === 1) return "The remaining image isn't ticked.";
    return remaining.length < data.images.length ? `None of the remaining ${count(all, "image")} ticked.` : `None of the ${count(all, "image")} ticked.`;
  }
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
  if (data.images.length > 0 && data.images.every((image) => image.done)) {
    return data.name ? "Selected copies have been written." : "Selected images have been shrunk in place.";
  }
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
  // a card written from the served page already is done, and never ticked again
  const on = data.images.map((image) => !image.done);
  const cards = [...document.querySelectorAll(".image")];
  const ticks = cards.map((card) => card.querySelector(".pick input"));
  const all = document.getElementById("all");
  const low = document.getElementById("low");
  const command = document.getElementById("command");
  const status = document.getElementById("status");
  const bar = document.querySelector(".bar");
  const lowIndices = () => data.images.flatMap((image, i) => (image.low && !image.done ? [i] : []));
  let lines = [];
  const update = () => {
    // what Copy said ("The command is selected") was about the commands before this change
    status.textContent = "";
    status.classList.toggle("hidden", true);
    const active = data.images.flatMap((image, i) => (image.done ? [] : [i]));
    const ticked = active.reduce((sum, i) => sum + (on[i] ? data.images[i].count : 0), 0);
    const picked = active.filter((i) => on[i]).length;
    const lows = lowIndices();
    if (all) {
      all.disabled = active.length === 0;
      all.checked = active.length > 0 && picked === active.length;
      all.indeterminate = picked > 0 && picked < active.length;
      low.disabled = !lows.some((i) => on[i]);
    }
    const lowFilterSpan = document.querySelector('input[name=show][value="low"] + span');
    if (lowFilterSpan) {
      const totalLow = data.images.filter((image) => image.low).length;
      lowFilterSpan.textContent = `Quality below 80 (${totalLow})`;
    }
    // a shrink from here, or another target, changes what the page says of the files
    if (data.serve && !data.name) {
      const { title, sum } = heading(data);
      document.title = `slimdeer review: ${title}`;
      document.querySelector("h1").textContent = title;
      document.querySelector(".sum").textContent = sum;
      document.getElementById("changes").textContent = changes(data);
    }
    const result = commands(data, on);
    lines = result.lines;
    document.getElementById("tally").textContent = tally(data, on);
    document.getElementById("say").textContent = instruction(data, ticked, lines.length, result.shell);
    command.textContent = lines.join("\n");
    bar.classList.toggle("empty", picked === 0);
    document.getElementById("copy").disabled = picked === 0;
    const apply = document.getElementById("apply");
    if (apply) apply.disabled = picked === 0 || Boolean(bar.dataset.busy);
    cards.forEach((card, i) => {
      card.classList.toggle("off", !on[i] && !data.images[i].done);
      ticks[i].checked = on[i];
    });
    const skipped = unticked(data, on);
    const box = document.getElementById("skipped");
    box.hidden = skipped.count === 0;
    if (skipped.count > 0) {
      const label = skipped.review ? "try quality 90 or exclude" : "keep as is in exclude";
      document.getElementById("skipped-summary").textContent = `Unticked (${count(skipped.count, "image")}): ${label}`;
      document.getElementById("retry-wrap")?.classList.toggle("hidden", !skipped.review);
      document.getElementById("retry").textContent = skipped.review;
      document.getElementById("exclude").textContent = skipped.exclude;
      const flagBox = document.getElementById("exclude-flags");
      if (flagBox) flagBox.textContent = skipped.flags;
    }
  };
  ticks.forEach((tick, i) => tick.addEventListener("change", () => {
    if (data.images[i].done) return;
    on[i] = tick.checked;
    update();
  }));
  all?.addEventListener("change", () => {
    data.images.forEach((image, i) => {
      if (!image.done) on[i] = all.checked;
    });
    update();
  });
  low?.addEventListener("click", () => {
    for (const i of lowIndices()) on[i] = false;
    update();
  });
  document.getElementById("copy").addEventListener("click", () => copy(lines, command));
  startViews(cards, bar);
  if (data.serve && typeof serveControls === "function") serveControls({ data, on, cards, ticks, update, status });
  update();
}

/** The public demo has only the comparison controls and a read-only command. */
export function startDemo() {
  const command = document.getElementById("command");
  document.getElementById("copy").addEventListener("click", () => copy([command.textContent], command));
  startViews([...document.querySelectorAll(".image")], document.querySelector(".bar"));
}

export function startViews(cards, bar) {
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
  let activeCard = cards[0] ?? null;
  cards.forEach((card) => {
    card.addEventListener?.("pointerenter", () => (activeCard = card));
    card.addEventListener?.("focusin", () => (activeCard = card));
  });
  document.addEventListener?.("keydown", (event) => {
    if ((event.key === "b" || event.key === "B") && !event.ctrlKey && !event.metaKey && !event.altKey) {
      activeCard?._holdBefore?.(true);
    }
  });
  document.addEventListener?.("keyup", (event) => {
    if (event.key === "b" || event.key === "B") activeCard?._holdBefore?.(false);
  });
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
      pan.focus?.({ preventScroll: true, focusVisible: false });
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
  let pinned = false;
  let held = false;
  const syncBefore = () => {
    const active = pinned || held;
    figure.classList.toggle("peeking", active);
    if (peek) {
      peek.setAttribute("aria-pressed", String(active));
      peek.textContent = pinned ? "Showing before" : "Hold for before";
    }
  };
  const holdBefore = (active) => {
    held = active;
    if (active) pinned = false;
    syncBefore();
  };
  card._holdBefore = holdBefore;
  if (peek) {
    let downAt = 0;
    peek.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      downAt = Date.now();
      peek.setPointerCapture(event.pointerId);
      held = true;
      syncBefore();
    });
    const releasePointer = () => {
      if (!downAt) return;
      const elapsed = Date.now() - downAt;
      downAt = 0;
      held = false;
      // Quick click (<180ms) toggles pinned state; sustained press releases back to After.
      if (elapsed < 180) pinned = !pinned;
      else pinned = false;
      syncBefore();
    };
    peek.addEventListener("pointerup", releasePointer);
    for (const type of ["pointercancel", "lostpointercapture"]) {
      peek.addEventListener(type, () => {
        if (!downAt) return;
        downAt = 0;
        held = false;
        syncBefore();
      });
    }
    // Keyboard / Voice Control / switch-access click with no pointerdown toggles pinned Before.
    peek.addEventListener("click", (event) => {
      if (event.detail === 0) {
        pinned = !pinned;
        syncBefore();
      }
    });
  }
  const canSpacePeek = (target) => target === slider || target === pan || radios.includes(target);
  card.addEventListener?.("keydown", (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "b" || event.key === "B" || (event.key === " " && canSpacePeek(event.target))) {
      event.preventDefault();
      event.stopPropagation();
      holdBefore(true);
    }
  });
  card.addEventListener?.("keyup", (event) => {
    if (event.key === "b" || event.key === "B" || (event.key === " " && canSpacePeek(event.target))) {
      event.stopPropagation();
      holdBefore(false);
    }
  });
  for (const control of [slider, pan]) {
    control.addEventListener("keydown", (event) => {
      if (event.key === " " || event.key === "b" || event.key === "B") {
        event.preventDefault();
        holdBefore(true);
      }
    });
    control.addEventListener("keyup", (event) => {
      if (event.key === " " || event.key === "b" || event.key === "B") holdBefore(false);
    });
    control.addEventListener("blur", () => {
      if (held) holdBefore(false);
    });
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
    status.classList.toggle("ok", copied);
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

/**
 * Interactive local `--review --serve` controls: live per-card quality target switching and one-click
 * shrinking or WebP/AVIF writing against the loopback session endpoint.
 */
export function serveControls({ data, on, cards, ticks, update, status }) {
  const token = data.serve.token;
  const apply = document.getElementById("apply");
  const stop = document.getElementById("stop");
  const bar = document.querySelector(".bar");
  let inflight = 0;
  let stopped = false;
  // while the ticked images are written, nothing on a card can change: a target or a tick chosen then
  // would never be the one written. Once the server is gone, no target can be previewed either, but
  // the ticks still choose what the commands shrink.
  const lock = (writing) => {
    cards.forEach((card, i) => {
      const done = Boolean(data.images[i].done);
      ticks[i].disabled = writing || done;
      for (const radio of card.querySelectorAll(".target-pick input")) radio.disabled = writing || stopped || done;
    });
  };
  const setBusy = (delta) => {
    inflight += delta;
    if (bar) {
      if (inflight > 0) bar.dataset.busy = "1";
      else delete bar.dataset.busy;
    }
    if (apply) {
      const anyPicked = data.images.some((image, i) => on[i] && !image.done);
      apply.disabled = stopped || inflight > 0 || !anyPicked;
    }
  };
  const sayStatus = (message, done = false) => {
    status.textContent = message;
    status.classList.toggle("ok", done);
    status.classList.toggle("hidden", !message);
  };
  const post = async (url, payload, signal) => {
    let res;
    try {
      res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Slimdeer-Token": token },
        body: JSON.stringify(payload),
        signal,
      });
    } catch (err) {
      if (err.name === "AbortError") throw err;
      // stopped from the terminal, the page or after its idle time
      throw new Error("The review server isn't running: run the review with --serve again to write from this page.");
    }
    const body = await res.json();
    if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
    return body;
  };
  // what a card says of its last write from here: done, or why not
  const note = (card, text, failed) => {
    let badge = card.querySelector(".done-note, .fail-note");
    if (!badge) {
      badge = document.createElement("p");
      card.querySelector(".head").after(badge);
    }
    badge.className = failed ? "fail-note" : "done-note";
    badge.textContent = text;
  };
  const makeDot = () => {
    const dot = document.createElement("span");
    dot.className = "dot";
    dot.setAttribute("aria-hidden", "true");
    dot.textContent = "·";
    return dot;
  };

  cards.forEach((card, index) => {
    const radios = [...card.querySelectorAll(".target-pick input")];
    // the card's latest request, given up when another target is chosen: the server then skips it,
    // if its turn hasn't come
    let asking = null;
    for (const radio of radios) {
      radio.addEventListener("change", async () => {
        if (data.images[index].done || stopped) return;
        const previousTarget = String(data.images[index].target);
        const wanted = radio.value === "auto" ? "auto" : Number(radio.value);
        asking?.abort();
        const controller = new AbortController();
        asking = controller;
        setBusy(1);
        sayStatus(`Re-measuring ${data.images[index].paths[0]} at ${wanted === "auto" ? "auto" : `quality ${wanted}`}...`);
        try {
          const next = await post("/api/target", { index, target: wanted }, controller.signal);
          if (asking !== controller || data.images[index].done) return;
          const image = data.images[index];
          image.target = wanted;
          if (next.proofs) image.proofs = next.proofs;
          image.original = next.original * image.count;
          image.compressed = next.compressed * image.count;
          image.canRaise = (wanted === "auto" ? 0 : wanted) < 90;
          image.suffix = `${wanted === "auto" ? "" : ` --target ${wanted}`}${data.format ? ` --format ${data.format}` : ""}`;
          image.low = next.outcome === "hit" && Math.round(next.score) < 80;
          card.classList.toggle("low-card", image.low);
          const afterImg = card.querySelector("img.after");
          if (afterImg) afterImg.src = next.after;
          const labels = card.querySelectorAll(".labels b");
          if (labels[1]) labels[1].textContent = unbroken(size(next.compressed));
          const stats = card.querySelector(".facts > p");
          if (stats) {
            const each = image.count > 1 ? " each" : "";
            const quality = next.outcome === "hit" ? `Quality ${Math.round(next.score)}/100: looks ${looks(next.score)}` : "Lossless: looks identical";
            stats.textContent = "";
            stats.append(unbroken(`${smaller(next.original, next.compressed)}% smaller, ${size(next.original)} → ${size(next.compressed)}${each} `));
            const qual = document.createElement("span");
            qual.className = `quality${image.low ? " low" : ""}`;
            qual.textContent = quality;
            stats.append(makeDot(), " ", qual);
            if (next.sameText) stats.append(" ", makeDot(), ` ${unbroken(next.sameText)}`);
          }
          const jumpRow = document.querySelector(`.index a[href="#image-${index}"]`)?.closest("tr");
          if (jumpRow) {
            jumpRow.classList.toggle("low-row", image.low);
            const cells = jumpRow.querySelectorAll("td");
            const each = image.count > 1 ? " each" : "";
            if (cells[1]) cells[1].textContent = `${size(next.original - next.compressed)}${each}`;
            if (cells[2]) cells[2].textContent = `${size(next.original)} → ${size(next.compressed)}${each}`;
            if (cells[3]) {
              const qSpan = cells[3].querySelector(".quality");
              if (qSpan) {
                qSpan.className = `quality${image.low ? " low" : ""}`;
                qSpan.textContent = next.outcome === "hit" ? String(Math.round(next.score)) : "lossless";
              }
            }
          }
          update();
          sayStatus("");
        } catch (err) {
          if (asking !== controller) return;
          for (const item of radios) item.checked = item.value === previousTarget;
          sayStatus(err.message);
        } finally {
          setBusy(-1);
        }
      });
    }
  });

  apply?.addEventListener("click", async () => {
    if (inflight > 0 || stopped) return;
    const picks = data.images
      .map((image, index) => (on[index] && !image.done ? { index, target: image.target === "auto" ? undefined : image.target } : null))
      .filter(Boolean);
    if (picks.length === 0) return;
    setBusy(1);
    lock(true);
    const label = apply.textContent;
    apply.textContent = data.format ? "Writing..." : "Shrinking...";
    try {
      // each card says what happened to it: some may be written while others failed
      const result = await post("/api/apply", { picks });
      for (const item of result.results) {
        const card = cards[item.index];
        if (item.status === "failed") {
          note(card, item.text, true);
          data.images[item.index].wrote = item.wrote;
          continue;
        }
        data.images[item.index].done = true;
        on[item.index] = false;
        card.classList.add("done");
        note(card, item.text, false);
      }
      update();
      sayStatus(result.summary, result.results.every((item) => item.status !== "failed"));
    } catch (err) {
      sayStatus(err.message);
    } finally {
      apply.textContent = label;
      lock(false);
      setBusy(-1);
    }
  });

  stop?.addEventListener("click", async () => {
    stop.disabled = true;
    try {
      await post("/api/close", {});
    } catch (err) {
      stop.disabled = false;
      sayStatus(err.message);
      return;
    }
    stopped = true;
    lock(false);
    apply?.remove();
    document.getElementById("server").textContent = "Stopped. The commands below still work; this page writes nothing now.";
  });
}
