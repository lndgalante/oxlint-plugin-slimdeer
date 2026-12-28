// PNG palette search and JPEG, WebP and AVIF rate control. The only host
// calls touching image data are codecs and SSIMULACRA2 evaluations.
#include <math.h>
#include <stdint.h>
#include <stdlib.h>

#define HOST(name) __attribute__((import_module("env"), import_name(#name)))
HOST(sd_score) double sd_score(const uint32_t *, unsigned, const uint8_t *, unsigned);
HOST(sd_encode) unsigned sd_encode(void);
HOST(sd_trial) double sd_trial(unsigned);
HOST(sd_size) unsigned sd_size(void);
HOST(sd_save) void sd_save(void);
HOST(sd_optimize) unsigned sd_optimize(unsigned);
HOST(sd_result) void sd_result(unsigned, double, double);

enum { ORIGINAL, HIT, MISS, EXACT, LOSSLESS };
enum { COLORS = 256, BINS = 786432, CACHE = 65536 };

static int clamp(int x, int min, int max) {
    return x < min ? min : x > max ? max : x;
}

// Modes 0/1 shrink PNG/JPEG, 2/3 write WebP, 4/5 write AVIF.
// One trial at a time. Estimate the next codec quality from the last
// score, then use the measured slope once the target is bracketed.
static void rate(unsigned mode, unsigned pixels, unsigned size, double target) {
    int jpeg = mode == 1, avif = mode >= 4;
    if (target < 0) {
        if (avif) target = mode == 5 ? 62.3 : 81.0;
        else if (mode == 2) target = 90;
        else target = fmin(90, 72.3 - 3.2 * log(pixels / 1e6));
    }
    int start = jpeg ? 0 : -1, lo = start, hi = 101;
    double guess = jpeg ? target + 2 : avif ? 49 + (target - 70) / 0.6 : target + 5;
    int q = clamp((int)(guess + 0.5), lo + 1, 100);
    double low = 0, high = 0, best = -1e9;
    unsigned bytes = size;
    while (hi - lo > 1) {
        double score = sd_trial(q);
        unsigned length = sd_size();
        if (score >= target) {
            hi = q;
            high = score;
        } else {
            lo = q;
            low = score;
        }
        if (score >= target || (hi == 101 && score > best)) {
            bytes = length;
            best = score;
            sd_save();
        }
        if (jpeg && length >= size && score < target) break;
        if (hi - lo <= 1) break;
        // The score typically rises faster near high JPEG qualities.
        double slope = jpeg && q >= 78 ? 1.2 : 0.55;
        double estimate = lo != start && hi <= 100
            ? lo + (target - low) * (hi - lo) / (high - low)
            : q + (target - score) / slope;
        q = clamp((int)(estimate + 0.5), lo + 1, hi - 1);
    }
    // Compare PNG's original pixels in lossless WebP to the lossy file.
    if (mode == 2) {
        double score = sd_trial(101);
        if (best < target || sd_size() <= bytes) {
            sd_save();
            sd_result(EXACT, target, score);
            return;
        }
    }
    if (jpeg && bytes >= size) sd_result(ORIGINAL, target, 100);
    else sd_result(best >= target ? HIT : MISS, target, best);
}

typedef struct { int v[4]; } Color;
typedef struct { Color color; int weight; } Point;
typedef struct { Point *points; unsigned count; int clear, flat; } Histogram;
typedef struct { uint64_t sum[4]; unsigned count; } Bin;
typedef struct { double sum[4], square[4], weight; } Moments;
typedef struct { unsigned begin, end; Color mean; int axis, cut; double error; } Box;
typedef struct { uint32_t key; unsigned index; } Entry;
static const int scale[4] = {2, 5, 1, 4};

// Premultiply over middle gray so invisible RGB never consumes palette
// entries. A separate alpha axis also penalizes errors on white and black.
static Color feature(uint32_t rgba) {
    Color c;
    int a = rgba >> 24;
    for (int i = 0; i < 3; i++) {
        int x = (rgba >> (8 * i)) & 255;
        c.v[i] = (x * a + 128 * (255 - a) + 127) / 255;
    }
    c.v[3] = a;
    return c;
}

static uint32_t pixel(Color c) {
    int a = c.v[3];
    if (!a) return 0;
    uint32_t rgba = (uint32_t)a << 24;
    for (int i = 0; i < 3; i++) {
        int x = (c.v[i] * 255 - 128 * (255 - a) + a / 2) / a;
        rgba |= (unsigned)clamp(x, 0, 255) << (8 * i);
    }
    return rgba;
}

static uint32_t pack(Color c) {
    return c.v[0] | (c.v[1] << 8) | (c.v[2] << 16) | ((unsigned)c.v[3] << 24);
}

static unsigned hash(uint32_t key) {
    return (key * 2654435761u) >> 16;
}

// Return zero as soon as a lossless palette becomes impossible.
static unsigned exact(const uint32_t *data, unsigned n, uint32_t *palette, uint8_t *indices) {
    unsigned slots[1024] = {0}, count = 0;
    for (unsigned i = 0; i < n; i++) {
        unsigned j = hash(data[i]) & 1023;
        while (slots[j] && palette[slots[j] - 1] != data[i]) j = (j + 1) & 1023;
        if (!slots[j]) {
            if (count == COLORS) return 0;
            palette[count++] = data[i];
            slots[j] = count;
        }
        indices[i] = slots[j] - 1;
    }
    return count;
}

// Six bits per channel for opaque pixels. Translucent pixels have a
// separate 5/5/5/4 grid. Work on occupied bins only, in first-seen order.
static Histogram histogram(const uint32_t *data, unsigned n) {
    unsigned *slots = calloc(BINS, sizeof(unsigned));
    if (!slots) abort();
    Bin *bins = NULL;
    unsigned count = 0, capacity = 0, repeats = 0;
    int clear = 0;
    for (unsigned i = 0; i < n; i++) {
        if (i && data[i] == data[i - 1]) repeats++;
        Color c = feature(data[i]);
        if (!c.v[3]) {
            clear = 1;
            continue;
        }
        int *v = c.v;
        unsigned key = v[3] == 255
            ? (v[0] >> 2) + ((v[1] >> 2) << 6) + ((v[2] >> 2) << 12)
            : 262144 + (v[0] >> 3) + ((v[1] >> 3) << 5) + ((v[2] >> 3) << 10) + ((v[3] >> 4) << 15);
        if (!slots[key]) {
            if (count == capacity) {
                capacity = capacity ? 2 * capacity : 512;
                if (capacity > BINS) capacity = BINS;
                bins = realloc(bins, capacity * sizeof(Bin));
                if (!bins) abort();
            }
            bins[count] = (Bin){0};
            slots[key] = ++count;
        }
        Bin *b = &bins[slots[key] - 1];
        for (int k = 0; k < 4; k++) b->sum[k] += v[k];
        b->count++;
    }
    free(slots);
    int flat = repeats >= n / 2;
    Point *points = malloc(count * sizeof(Point));
    if (!points && count) abort();
    for (unsigned i = 0; i < count; i++) {
        unsigned m = bins[i].count;
        for (int k = 0; k < 4; k++) points[i].color.v[k] = (bins[i].sum[k] + m / 2) / m;
        // Keep true frequencies for flat artwork. Give rare hues more
        // influence on textured images, with count^(3/4) in fixed point.
        double root = sqrt(m);
        points[i].weight = flat ? (int)m : (int)(root * sqrt(root) * 16);
    }
    free(bins);
    return (Histogram){points, count, clear, flat};
}

static void add(Moments *m, Point p) {
    m->weight += p.weight;
    for (int k = 0; k < 4; k++) {
        double x = p.color.v[k];
        m->sum[k] += p.weight * x;
        m->square[k] += p.weight * x * x;
    }
}

static Color center(Moments m) {
    Color c;
    for (int k = 0; k < 4; k++) c.v[k] = (int)(m.sum[k] / m.weight + 0.5);
    return c;
}

static Box box(const Point *points, unsigned begin, unsigned end) {
    Moments m = {0};
    for (unsigned i = begin; i < end; i++) add(&m, points[i]);
    Box b = {begin, end, center(m), 0, 0, 0};
    for (int k = 0; k < 4; k++) {
        double avg = m.sum[k] / m.weight;
        double error = scale[k] * (m.square[k] - avg * m.sum[k]);
        if (error > b.error) {
            b.error = error;
            b.axis = k;
            b.cut = (int)avg;
        }
    }
    return b;
}

static int distance(Color a, Color b) {
    int d = 0;
    for (int k = 0; k < 4; k++) {
        int diff = a.v[k] - b.v[k];
        d += scale[k] * diff * diff;
    }
    return d;
}

static unsigned nearest(Color c, const Color *colors, unsigned count) {
    int best = 1000000;
    unsigned index = 0;
    for (unsigned i = 0; i < count; i++) {
        int d = distance(c, colors[i]);
        if (d < best) {
            best = d;
            index = i;
            if (!d) break;
        }
    }
    return index;
}

// Bisect the axis with the greatest weighted squared error, then run
// Lloyd steps to let colors cross the boundaries of their boxes. Spend
// extra effort at full capacity, which sets the automatic target.
static unsigned quantize(Point *points, unsigned n, unsigned limit, Color *colors, uint32_t *palette) {
    if (!n) return 0;
    Box boxes[COLORS];
    unsigned count = 1;
    boxes[0] = box(points, 0, n);
    while (count < limit) {
        unsigned j = 0;
        for (unsigned i = 1; i < count; i++) if (boxes[i].error > boxes[j].error) j = i;
        Box b = boxes[j];
        if (b.error < 0.001) break;
        unsigned cut = b.begin;
        for (unsigned i = b.begin; i < b.end; i++) {
            if (points[i].color.v[b.axis] <= b.cut) {
                Point tmp = points[i];
                points[i] = points[cut];
                points[cut++] = tmp;
            }
        }
        boxes[j] = box(points, b.begin, cut);
        boxes[count++] = box(points, cut, b.end);
    }
    for (unsigned i = 0; i < count; i++) colors[i] = boxes[i].mean;
    int passes = limit >= 255 ? 6 : 2;
    for (int pass = 0; pass < passes; pass++) {
        Moments sums[COLORS] = {0};
        for (unsigned i = 0; i < n; i++) add(&sums[nearest(points[i].color, colors, count)], points[i]);
        for (unsigned i = 0; i < count; i++) if (sums[i].weight) colors[i] = center(sums[i]);
    }
    for (unsigned i = 0; i < count; i++) {
        palette[i] = pixel(colors[i]);
        colors[i] = feature(palette[i]);
    }
    return count;
}

static void remap(const uint32_t *data, unsigned n, unsigned width, unsigned height,
                  const Color *colors, unsigned count, int strength, int flat, uint8_t *indices) {
    Entry *cache = calloc(CACHE, sizeof(Entry));
    Color *errors = calloc((width + 2) * 2, sizeof(Color));
    if (!cache || !errors) abort();
    unsigned frame = width * height;
    for (unsigned y = 0; y < n / width; y++) {
        Color *row = errors + (y % 2) * (width + 2) + 1;
        Color *next = errors + (1 - y % 2) * (width + 2) + 1;
        for (unsigned x = 0; x < width; x++) {
            unsigned i = y * width + x;
            // Only zero alpha in the source guarantees a clear palette
            // entry. If diffusion drives alpha to zero, use nearest().
            if (!(data[i] >> 24) || (i >= frame && data[i] == data[i - frame])) {
                row[x] = (Color){0};
                indices[i] = !(data[i] >> 24) ? count - 1 : indices[i - frame];
                continue;
            }
            Color c = feature(data[i]);
            if (strength) {
                for (int k = 0; k < 4; k++) {
                    if (k == 3 && c.v[3] == 255) continue;
                    c.v[k] = clamp(c.v[k] + row[x].v[k] * strength / 256, 0, 255);
                }
            }
            row[x] = (Color){0};
            uint32_t key = pack(c);
            Entry *slot = &cache[hash(key)];
            if (!slot->index || slot->key != key) {
                slot->key = key;
                slot->index = nearest(c, colors, count) + 1;
            }
            unsigned index = slot->index - 1;
            // Longer runs compress better. Prefer a neighbor if its
            // weighted squared distance is within 40 of the nearest.
            // Leave edges in flat graphics alone.
            if (!flat && x && y % height) {
                unsigned left = indices[i - 1], up = indices[i - width];
                int ld = distance(c, colors[left]), ud = distance(c, colors[up]);
                int limit = distance(c, colors[index]) + 40;
                if (ld < limit || ud < limit) index = ld < ud ? left : up;
            }
            indices[i] = index;
            if (!strength) continue;
            for (int k = 0; k < 4; k++) {
                int d = clamp(c.v[k] - colors[index].v[k], -32, 32);
                if (x + 1 < width) row[x + 1].v[k] += d * 7;
                if ((y + 1) % height) {
                    if (x) next[x - 1].v[k] += d * 3;
                    next[x].v[k] += d * 5;
                    if (x + 1 < width) next[x + 1].v[k] += d;
                }
            }
        }
    }
    free(cache);
    free(errors);
}

static void png(const uint32_t *data, unsigned n, unsigned w, unsigned h,
                unsigned size, double target, uint8_t *indices) {
    uint32_t palette[COLORS];
    Color colors[COLORS];
    unsigned exact_count = exact(data, n, palette, indices);
    unsigned bytes = 0, outcome = EXACT;
    double best = -1e9;
    if (exact_count) {
        if (target < 0) target = 90;
        sd_score(palette, exact_count, indices, n);
        // Keep a lossless palette unless a lossy one saves another 15%.
        bytes = (unsigned)(sd_encode() * 0.85);
        best = 100;
        sd_save();
    }
    if (!exact_count || (exact_count > 4 && target < 100)) {
        Histogram hist = histogram(data, n);
        int strength = 0;
        int lo = 1, hi = exact_count ? exact_count : 257;
        double low = 0, high = 100;
        int limit = exact_count ? clamp(hi / 3, 2, hi - 1) : COLORS;
        for (int step = 0; step < 5; step++) {
            unsigned count = quantize(hist.points, hist.count, limit - hist.clear, colors, palette);
            if (hist.clear) {
                palette[count] = 0;
                colors[count++] = feature(0);
            }
            // Reduce diffusion for the second trial, turning it off on
            // flat art. Keep a successful mode for smaller palette trials.
            int first = !step && !exact_count;
            const int modes[] = {12, hist.flat ? 0 : 8, 14};
            double top = -1e9;
            for (int variant = first ? 0 : 1; variant < 3; variant++) {
                int d = first ? modes[variant] : strength;
                remap(data, n, w, h, colors, count, d, hist.flat, indices);
                double score = sd_score(palette, count, indices, n);
                if (target < 0) target = fmin(90, fmax(0, score - 0.5));
                if (score >= target || score > best) {
                    unsigned length = sd_encode();
                    if (best < target || length < bytes) {
                        bytes = length;
                        best = score;
                        outcome = score >= target ? HIT : MISS;
                        sd_save();
                    }
                }
                if (score >= target || score > top) {
                    top = score;
                    strength = d;
                }
                if (!first || (variant == 1 && top >= target)) break;
            }
            if (top >= target) {
                hi = limit;
                high = top;
            } else {
                lo = limit;
                low = top;
            }
            if (hi == 257 || hi - lo <= 1 || high - target < 0.2) break;
            // Predict the next palette from the remaining quality margin,
            // then interpolate between the last miss and the smallest hit.
            double guess = lo == 1 ? hi * (100 - high) / (100 - target)
                                    : lo + (hi - lo) * (target - low) / (high - low);
            limit = clamp((int)(guess + 0.5), lo + 1, hi - 1);
        }
        free(hist.points);
    }
    unsigned length = sd_optimize(0);
    if (length >= size) {
        length = sd_optimize(1);
        outcome = length < size ? LOSSLESS : ORIGINAL;
        best = 100;
    }
    sd_result(outcome, target, best);
}

__attribute__((export_name("sd_run")))
void sd_run(const uint32_t *data, unsigned n, unsigned w, unsigned h, unsigned size,
            double target, unsigned mode) {
    if (mode) {
        rate(mode, w * h, size, target);
        return;
    }
    uint8_t *indices = malloc(n);
    if (!indices) abort();
    png(data, n, w, h, size, target, indices);
    free(indices);
}
