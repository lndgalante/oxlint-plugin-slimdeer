// Built as a child module of jpeg.rs in a private copy of the pinned source so
// we can use its ICC and orientation helpers. No calls into its compressor,
// palette builder, remapper or search. Each instance serves one worker.
use crate::{
    apng, codec, jpeg,
    ssim_stream::{self, ImageInput, Scratch},
    RGBA,
};
use std::cell::RefCell;

enum Conversion {
    Webp(crate::webp::bridge::Encoder),
    Avif(crate::avif::bridge::Encoder),
}

struct Photo {
    samples: Vec<u8>,
    components: usize,
    icc: Option<Vec<u8>>,
    exif: Option<Vec<u8>>,
}

#[derive(Default)]
struct Session {
    input: Vec<u8>,
    pixels: Vec<RGBA>,
    pixels_has_alpha: bool,
    width: usize,
    height: usize,
    animation: Option<apng::Timing>,
    photo: Option<Photo>,
    conversion: Option<Conversion>,
    scratch: Option<Scratch>,
    palette: Vec<RGBA>,
    indices: Vec<u8>,
    last_encoded_colors: usize,
    saved_palette: Vec<RGBA>,
    saved_indices: Vec<u8>,
    file: Vec<u8>,
    unwritten: usize, // bytes of a JPEG's color profile and orientation that `file`, a probe, leaves out
    saved: Vec<u8>,
    error: String,
}

thread_local! {
    static STATE: RefCell<Session> = RefCell::new(Session::default());
}

fn with<T>(f: impl FnOnce(&mut Session) -> T) -> T {
    STATE.with_borrow_mut(f)
}

fn attempt<T: Default>(f: impl FnOnce(&mut Session) -> Result<T, codec::Error>) -> T {
    with(|s| match f(s) {
        Ok(value) => value,
        Err(error) => {
            s.error = error.to_string();
            T::default()
        }
    })
}

/// Decode a JPEG directly into raw 1-byte (Gray) or 3-byte (RGB) samples without
/// allocating an intermediate RGBA buffer.
fn decode_jpeg_raw(bytes: &[u8]) -> Result<(Vec<u8>, usize, usize, bool, Option<Vec<u8>>, u16), codec::Error> {
    use zune_core::{bytestream::ZCursor, colorspace::ColorSpace, options::DecoderOptions};
    use zune_jpeg::JpegDecoder;

    let options = DecoderOptions::default()
        .set_max_width(mozjpeg::MAX_SIDE)
        .set_max_height(mozjpeg::MAX_SIDE);
    let mut decoder = JpegDecoder::new_with_options(ZCursor::new(bytes), options);
    decoder.decode_headers().map_err(jpeg::unreadable)?;
    let gray = match decoder.input_colorspace() {
        Some(ColorSpace::Luma) => true,
        Some(ColorSpace::YCbCr | ColorSpace::RGB) => false,
        Some(ColorSpace::CMYK | ColorSpace::YCCK) => return Err("CMYK JPEGs aren't supported".into()),
        other => return Err(format!("JPEGs in {other:?} aren't supported").into()),
    };
    let icc = decoder.icc_profile();
    let orientation = decoder.exif().and_then(|exif| jpeg::exif_orientation(exif)).unwrap_or(1);
    let options = decoder.options().jpeg_set_out_colorspace(if gray {
        ColorSpace::Luma
    } else {
        ColorSpace::RGB
    });
    let mut decoder = JpegDecoder::new_with_options(ZCursor::new(bytes), options);
    let samples = decoder.decode().map_err(jpeg::unreadable)?;
    let (width, height) = decoder.dimensions().ok_or("not a JPEG slimdeer can read")?;
    let comps = if gray { 1usize } else { 3usize };
    let expected = width
        .checked_mul(height)
        .and_then(|n| n.checked_mul(comps))
        .ok_or("JPEG dimensions too large")?;
    if width == 0 || height == 0 || samples.len() != expected {
        return Err("truncated or invalid JPEG pixel data".into());
    }
    Ok((samples, width, height, gray, icc, orientation))
}

/// Fast decode of our own mozjpeg candidate whose colorspace is already known.
fn decode_jpeg_candidate(bytes: &[u8], gray: bool) -> Result<Vec<u8>, codec::Error> {
    use zune_core::{bytestream::ZCursor, colorspace::ColorSpace, options::DecoderOptions};
    use zune_jpeg::JpegDecoder;

    let options = DecoderOptions::default()
        .set_max_width(mozjpeg::MAX_SIDE)
        .set_max_height(mozjpeg::MAX_SIDE)
        .jpeg_set_out_colorspace(if gray { ColorSpace::Luma } else { ColorSpace::RGB });
    let mut decoder = JpegDecoder::new_with_options(ZCursor::new(bytes), options);
    decoder.decode().map_err(jpeg::unreadable)
}

/// Pack an indexed image into an `oxipng::RawImage` at its minimal bit depth with
/// translucent entries first for minimal `tRNS`.
fn raw_indexed(palette: &[RGBA], indices: &[u8], w: usize, h: usize) -> Result<oxipng::RawImage, codec::Error> {
    let (ordered, renumber, depth) = codec::palette_order(palette);
    let depth_usize = depth as usize;
    let per_byte = 8 / depth_usize;
    let row_bytes = w.div_ceil(per_byte);
    let mut data = vec![0u8; row_bytes * h];
    if depth == 8 {
        for (dst, &idx) in data.iter_mut().zip(indices.iter()) {
            *dst = renumber[idx as usize];
        }
    } else {
        for (y, line) in indices.chunks_exact(w).enumerate() {
            let row = &mut data[y * row_bytes..(y + 1) * row_bytes];
            for (x, &idx) in line.iter().enumerate() {
                row[x / per_byte] |= renumber[idx as usize] << (8 - depth_usize * (1 + x % per_byte));
            }
        }
    }
    let bit_depth = match depth {
        1 => oxipng::BitDepth::One,
        2 => oxipng::BitDepth::Two,
        4 => oxipng::BitDepth::Four,
        _ => oxipng::BitDepth::Eight,
    };
    let pal: Vec<oxipng::RGBA8> = ordered.iter().map(|c| oxipng::RGBA8::new(c.r, c.g, c.b, c.a)).collect();
    Ok(oxipng::RawImage::new(
        w as u32,
        h as u32,
        oxipng::ColorType::Indexed { palette: pal },
        bit_depth,
        data,
    )?)
}

/// Fast single-pass libdeflate candidate PNG encode for search size comparisons.
fn encode_png_fast(palette: &[RGBA], indices: &[u8], w: usize, h: usize) -> Result<Vec<u8>, codec::Error> {
    let raw = raw_indexed(palette, indices, w, h)?;
    let mut opts = oxipng::Options::default();
    opts.filters = oxipng::indexset! { oxipng::FilterStrategy::NONE };
    opts.deflater = oxipng::Deflater::Libdeflater { compression: 4 };
    opts.bit_depth_reduction = false;
    opts.color_type_reduction = false;
    opts.palette_reduction = false;
    opts.grayscale_reduction = false;
    opts.fast_evaluation = false;
    Ok(raw.create_optimized_png(&opts)?)
}

/// Final `oxipng -o 2` directly from `(palette, indices)` without inflating a candidate PNG.
fn optimize_indexed_final(palette: &[RGBA], indices: &[u8], w: usize, h: usize) -> Result<Vec<u8>, codec::Error> {
    let raw = raw_indexed(palette, indices, w, h)?;
    let mut opts = oxipng::Options::from_preset(2);
    opts.strip = oxipng::StripChunks::All;
    Ok(raw.create_optimized_png(&opts)?)
}

#[no_mangle]
pub fn reset() {
    with(|s| *s = Session::default());
}

#[no_mangle]
pub fn input(len: usize) -> *mut u8 {
    with(|s| {
        s.input.resize(len, 0);
        s.input.as_mut_ptr()
    })
}

#[no_mangle]
pub fn decode(copy: u32) -> u32 {
    attempt(|s| {
        let photo = jpeg::is_jpeg(&s.input);
        if copy != 0 {
            let (encoder, w, h) = if copy == 2 {
                let (mut e, w, h) = crate::webp::bridge::Encoder::new(&s.input)?;
                s.pixels = std::mem::take(&mut e.png);
                (Conversion::Webp(e), w, h)
            } else if copy == 4 {
                let (e, w, h) = crate::avif::bridge::Encoder::new(&s.input)?;
                (Conversion::Avif(e), w, h)
            } else {
                return Err("unknown conversion".into());
            };
            s.input = Vec::new();
            s.width = w;
            s.height = h;
            s.conversion = Some(encoder);
        } else if photo {
            let (samples, w, h, gray, icc, orientation) = decode_jpeg_raw(&s.input)?;
            s.width = w;
            s.height = h;
            s.photo = Some(Photo {
                samples,
                components: if gray { 1 } else { 3 },
                icc: icc.filter(|icc| !jpeg::is_srgb(icc)),
                exif: (orientation != 1).then(|| jpeg::orientation_exif(orientation)),
            });
            // Release original compressed bitstream immediately; streaming scorer
            // reads directly from `Photo.samples` with zero pixel duplication.
            s.input = Vec::new();
        } else if apng::is_animated(&s.input) {
            let a = apng::decode(&s.input)?;
            s.width = a.width;
            s.height = a.height;
            s.pixels = a.pixels;
            s.animation = Some(a.timing);
        } else {
            let p = codec::decode(&s.input)?;
            s.width = p.width;
            s.height = p.height;
            s.pixels = p.pixels;
        }
        if !s.pixels.is_empty() {
            s.pixels_has_alpha = s.pixels.iter().any(|p| p.a < 255);
            s.palette.resize(256, RGBA::default());
            s.indices.resize(s.pixels.len(), 0);
        }
        Ok(copy + photo as u32)
    })
}

impl Session {
    fn validate_indexed(&self, colors: usize) -> Result<(), codec::Error> {
        if colors == 0 || colors > self.palette.len() {
            return Err("invalid palette size".into());
        }
        if self.indices.is_empty() || (colors < 256 && self.indices.iter().any(|&i| i as usize >= colors)) {
            return Err("invalid palette index".into());
        }
        Ok(())
    }

    fn expand_indexed(&self, colors: usize) -> Result<Vec<RGBA>, codec::Error> {
        self.validate_indexed(colors)?;
        let palette = &self.palette[..colors];
        Ok(self.indices.iter().map(|&i| palette[i as usize]).collect())
    }

    fn score_indexed(&mut self, colors: usize) -> Result<f64, codec::Error> {
        self.validate_indexed(colors)?;
        let (w, h) = (self.width, self.height);
        let count = if self.animation.is_some() {
            self.pixels.len()
        } else {
            w * h
        };
        if self.indices.len() != count {
            return Err("wrong pixel count".into());
        }
        if let Some(Conversion::Webp(e)) = &self.conversion {
            return e.score_indexed(&self.palette[..colors], &self.indices);
        }
        if self.scratch.is_none() {
            self.scratch = Some(Scratch::new(w, h)?);
        }
        let scratch = self.scratch.as_mut().unwrap();
        let palette = &self.palette[..colors];
        if self.animation.is_some() {
            let mut worst = 100f64;
            let frame_px = w * h;
            let total_frames = self.pixels.len() / frame_px;
            for (idx_frame, (src, idx)) in self
                .pixels
                .chunks_exact(frame_px)
                .zip(self.indices.chunks_exact(frame_px))
                .enumerate()
            {
                let score = scratch.score_frame(
                    idx_frame,
                    total_frames,
                    ImageInput::Rgba(src),
                    ImageInput::Indexed { palette, indices: idx },
                );
                worst = ssim_stream::lower(worst, score);
            }
            return Ok(worst);
        }
        let has_alpha = self.pixels_has_alpha || palette.iter().any(|p| p.a < 255);
        Ok(scratch.score_known_alpha(
            ImageInput::Rgba(&self.pixels),
            ImageInput::Indexed { palette, indices: &self.indices },
            has_alpha,
        ))
    }

    fn score_photo_samples(&mut self, candidate: &[u8], gray: bool, use_cache: bool) -> Result<f64, codec::Error> {
        let (w, h) = (self.width, self.height);
        let expected = w * h * if gray { 1 } else { 3 };
        if candidate.len() != expected {
            return Err("wrong pixel count".into());
        }
        let p = self.photo.as_ref().ok_or("missing JPEG pixels")?;
        if self.scratch.is_none() {
            self.scratch = Some(Scratch::new(w, h)?);
        }
        let scratch = self.scratch.as_mut().unwrap();
        let src = if p.components == 1 {
            ImageInput::Gray(&p.samples)
        } else {
            ImageInput::Rgb(&p.samples)
        };
        let dst = if gray {
            ImageInput::Gray(candidate)
        } else {
            ImageInput::Rgb(candidate)
        };
        Ok(if use_cache {
            scratch.score(src, dst)
        } else {
            scratch.score_uncached(src, dst)
        })
    }
}

/// A fixed comparison whose result the host knows (ssim_stream.rs). Uses none of the session's state.
#[no_mangle]
pub fn self_check() -> f64 {
    ssim_stream::self_check()
}

#[no_mangle]
pub fn score_png(colors: usize) -> f64 {
    attempt(|s| {
        s.last_encoded_colors = 0;
        s.score_indexed(colors)
    })
}

#[no_mangle]
pub fn encode_png(colors: usize) -> usize {
    attempt(|s| {
        s.validate_indexed(colors)?;
        s.last_encoded_colors = 0;
        s.file = match (&s.conversion, &s.animation) {
            (Some(Conversion::Webp(e)), _) => e.lossless(&s.expand_indexed(colors)?)?,
            (_, Some(timing)) => apng::encode(&s.palette[..colors], &s.indices, s.width, s.height, timing),
            _ => {
                s.last_encoded_colors = colors;
                encode_png_fast(&s.palette[..colors], &s.indices, s.width, s.height)?
            }
        };
        Ok(s.file.len())
    })
}

#[no_mangle]
pub fn optimize(original: bool) -> usize {
    attempt(|s| {
        s.last_encoded_colors = 0;
        let optimized = if !original && !s.saved_palette.is_empty() && s.animation.is_none() {
            optimize_indexed_final(&s.saved_palette, &s.saved_indices, s.width, s.height)?
        } else if original {
            match codec::optimize(&s.input) {
                Ok(png) => png,
                // oxipng turns down some files the decoder reads, such as one with a wrong checksum
                // in its text or after its image data. The file itself says that this pass saves nothing.
                Err(_) => {
                    s.file = s.input.clone();
                    return Ok(s.file.len());
                }
            }
        } else {
            codec::optimize(&s.saved)?
        };
        s.file = codec::with_chunks(&optimized, &codec::color_chunks(&s.input));
        Ok(s.file.len())
    })
}

#[no_mangle]
pub fn trial(quality: u32, setting: u32) -> f64 {
    attempt(|s| {
        s.last_encoded_colors = 0;
        s.unwritten = 0;
        if quality > 100 {
            return Err("quality exceeds 100".into());
        }
        if let Some(encoder) = &s.conversion {
            let (file, score) = match encoder {
                Conversion::Webp(e) if setting == 1 => (e.lossless(&s.pixels)?, 100.0),
                Conversion::Webp(e) => e.trial(quality)?,
                Conversion::Avif(e) => e.trial(quality, setting)?,
            };
            s.file = file;
            return Ok(score);
        }
        if quality == 0 {
            return Err("JPEG quality must be positive".into());
        }
        if setting > 1 {
            return Err("invalid JPEG setting".into());
        }
        let progressive = setting == 1;
        let (gray, file) = {
            let p = s.photo.as_ref().ok_or("missing JPEG pixels")?;
            let options = mozjpeg::Options {
                quality: quality as u8,
                quant_table: Some(2),
                full_chroma: false,
                progressive,
            };
            let file = mozjpeg::encode(
                &p.samples,
                s.width,
                s.height,
                p.components,
                &options,
                if progressive { p.icc.as_deref() } else { None },
                if progressive { p.exif.as_deref() } else { None },
            )?;
            (p.components == 1, file)
        };
        if !progressive {
            // a marker's 4 bytes, and for each 65519 bytes of profile the 14 that name it (mozjpeg/src/lib.rs)
            let p = s.photo.as_ref().unwrap();
            let icc = p.icc.as_ref().map_or(0, |icc| icc.len() + icc.len().div_ceil(65519) * 18);
            s.unwritten = icc + p.exif.as_ref().map_or(0, |exif| exif.len() + 4);
        }
        s.file = file;
        let samples = decode_jpeg_candidate(&s.file, gray)?;
        s.score_photo_samples(&samples, gray, true)
    })
}

#[no_mangle]
pub fn save() {
    with(|s| {
        std::mem::swap(&mut s.file, &mut s.saved);
        if s.last_encoded_colors > 0 {
            s.saved_palette.clear();
            s.saved_palette.extend_from_slice(&s.palette[..s.last_encoded_colors]);
            s.saved_indices.clear();
            s.saved_indices.extend_from_slice(&s.indices);
            s.last_encoded_colors = 0;
        }
    });
}

// Verification reopens the final encoded file, independently of candidate scores.
#[no_mangle]
pub fn verify(len: usize) -> f64 {
    attempt(|s| {
        let bytes = s.file.get(..len).ok_or("invalid verification buffer")?;
        if s.photo.is_some() {
            let (samples, w, h, gray, _, _) = decode_jpeg_raw(bytes)?;
            if (w, h) != (s.width, s.height) {
                return Err("dimensions changed".into());
            }
            return s.score_photo_samples(&samples, gray, false);
        }
        let (pixels, w, h) = if s.animation.is_some() {
            let a = apng::decode(bytes)?;
            if let Some(timing) = &s.animation {
                if timing.delays != a.timing.delays
                    || timing.plays != a.timing.plays
                    || timing.default_image != a.timing.default_image
                {
                    return Err("animation timing changed".into());
                }
            }
            (a.pixels, a.width, a.height)
        } else {
            let p = codec::decode(bytes)?;
            (p.pixels, p.width, p.height)
        };
        if (w, h) != (s.width, s.height) {
            return Err("dimensions changed".into());
        }
        if s.scratch.is_none() {
            s.scratch = Some(Scratch::new(w, h)?);
        }
        let scratch = s.scratch.as_mut().unwrap();
        if s.animation.is_some() {
            let mut worst = 100f64;
            for (a, b) in s.pixels.chunks_exact(w * h).zip(pixels.chunks_exact(w * h)) {
                worst = ssim_stream::lower(worst, scratch.score_uncached(ImageInput::Rgba(a), ImageInput::Rgba(b)));
            }
            return Ok(worst);
        }
        Ok(scratch.score_uncached(ImageInput::Rgba(&s.pixels), ImageInput::Rgba(&pixels)))
    })
}

#[no_mangle]
pub fn verification_buffer(len: usize) -> *mut u8 {
    with(|s| {
        s.file.resize(len, 0);
        s.file.as_mut_ptr()
    })
}

macro_rules! access {
    ($name:ident, $s:ident, $e:expr) => {
        #[no_mangle]
        pub fn $name() -> usize {
            with(|$s| $e as usize)
        }
    };
}
access!(width, s, s.width);
access!(height, s, s.height);
access!(pixels, s, s.pixels.as_ptr());
access!(count, s, s.indices.len());
access!(palette, s, s.palette.as_mut_ptr());
access!(indices, s, s.indices.as_mut_ptr());
// what the file a trial made would take when written: the search compares probes with final files
access!(size, s, s.file.len() + s.unwritten);
access!(
    minimum,
    s,
    match &s.conversion {
        Some(Conversion::Webp(e)) => e.minimum(),
        _ => 0,
    }
);
access!(output, s, s.saved.as_ptr());
access!(output_len, s, s.saved.len());
access!(error, s, s.error.as_ptr());
access!(error_len, s, s.error.len());
