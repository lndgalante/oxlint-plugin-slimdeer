"""Benchmark the changed-image CLI on two Linux CPUs. Run with python3 bench/pr.py."""
import hashlib
import json
import os
import platform
import shutil
import statistics
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

BENCH = Path(__file__).resolve().parent
ROOT = BENCH.parent
RUNS = 3


def main():
    if sys.platform != "linux":
        sys.exit("This benchmark needs Linux for CPU affinity and peak RSS in KiB.")
    cpus = sorted(os.sched_getaffinity(0))[:2]
    if len(cpus) != 2:
        sys.exit("This benchmark needs two available logical CPUs.")
    os.sched_setaffinity(0, cpus)

    screenshot, photo = fixtures()
    cases = [
        ("Text change only", "README.md", b"An updated caption.\n", 0),
        ("One screenshot", "devtools.png", screenshot, 1),
        ("One camera photo", "bumble-bee-salvia.jpg", photo, 1),
    ]
    node = subprocess.check_output(["node", "--version"], text=True).strip()
    version = json.loads((ROOT / "package.json").read_bytes())["version"]
    print(f"Slimdeer {version}, Node {node}, Linux {platform.release()} {platform.machine()}, two logical CPUs.")
    print(f"\n| PR | Cold median, {RUNS} runs | Highest peak RSS | Images measured per run |")
    print("|---|---:|---:|---:|")
    with tempfile.TemporaryDirectory(prefix="slimdeer-pr-") as folder:
        work = Path(folder)

        def git(*args):
            subprocess.run(["git", "-c", "user.name=Benchmark", "-c", "user.email=bench@example.invalid",
                            "-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", *args],
                           cwd=work, check=True, stdout=subprocess.DEVNULL)

        git("init", "--quiet")
        (work / "package.json").write_text('{"private":true}\n')
        shutil.copyfile(ROOT / "example/public/photo.jpg", work / "existing.jpg")
        (work / "README.md").write_text("A caption.\n")
        git("add", "package.json", "existing.jpg", "README.md")
        git("commit", "-qm", "Base site")
        for label, name, data, expected in cases:
            (work / name).write_bytes(data)
            git("add", name)
            git("commit", "-qm", label)
            runs = [measure(work, label, expected, run) for run in range(RUNS)]
            elapsed = statistics.median(ms for ms, _ in runs)
            peak = max(peak for _, peak in runs)
            print(f"| {label} | {elapsed:.0f} ms | {peak / 1024:.1f} MiB | {expected} |", flush=True)


def measure(work, label, expected, run):
    cache = work / "node_modules/.cache/slimdeer"
    if cache.exists():
        shutil.rmtree(cache)
    with tempfile.TemporaryFile() as output:
        args = ["node", str(ROOT / "bin/slimdeer.js"), "--check", "--since", "HEAD^", "--jobs", "2", "--json"]
        start = time.monotonic()
        with subprocess.Popen(args, cwd=work, stdout=output) as cli:
            # wait4 returns this invocation's high-water mark, independent of earlier checks.
            _, status, usage = os.wait4(cli.pid, 0)
            cli.returncode = os.waitstatus_to_exitcode(status)
        ms = (time.monotonic() - start) * 1000
        if cli.returncode not in (0, 1):
            raise RuntimeError(f"{label}, run {run + 1}: CLI exited {cli.returncode}")
        output.seek(0)
        report = json.load(output)
        counts = report["counts"]
        if (counts["checked"], counts["measured"], counts["errors"]) != (expected, expected, 0):
            raise RuntimeError(f"{label}, run {run + 1}: unexpected counts {counts}")
        if cli.returncode != int(bool(report["images"])):
            raise RuntimeError(f"{label}, run {run + 1}: unexpected exit {cli.returncode}")
        print(f"{label}, run {run + 1}: {ms:.0f} ms, {usage.ru_maxrss / 1024:.1f} MiB", file=sys.stderr)
        return ms, usage.ru_maxrss


def fixtures():
    trials = json.loads((BENCH / "trial-images.json").read_bytes())
    vue = next(project for project in trials if project["id"] == "vue")
    image = next(file for file in vue["files"] if file["path"].endswith("/devtools.png"))
    url = f"https://raw.githubusercontent.com/{vue['repo']}/{vue['commit']}/{image['path']}"
    screenshot = read_image(url, BENCH / ".images/trials/vue" / image["path"])
    header = f"blob {len(screenshot)}\0".encode()
    if hashlib.sha1(header + screenshot).hexdigest() != image["sha"]:
        raise ValueError("Vue Devtools screenshot differs from trial-images.json")

    images = json.loads((BENCH / "images.json").read_bytes())
    photo = next(image for image in images if image["name"] == "bumble-bee-salvia.jpg")
    data = read_image(photo["url"], BENCH / ".images" / photo["name"])
    if hashlib.sha256(data).hexdigest() != photo["sha256"]:
        raise ValueError("Camera photo differs from images.json")
    return screenshot, data


def read_image(url, path):
    if path.exists():
        return path.read_bytes()
    request = urllib.request.Request(url, headers={"User-Agent": "oxlint-plugin-slimdeer-bench (https://github.com/lndgalante/oxlint-plugin-slimdeer)"})
    with urllib.request.urlopen(request, timeout=60) as response:
        return response.read()


if __name__ == "__main__":
    main()
