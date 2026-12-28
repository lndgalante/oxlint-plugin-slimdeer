// Built as a child module of jpeg.rs in a private copy of the pinned source so
// we can use its ICC and orientation helpers. No calls into its compressor,
// palette builder, remapper or search. Each instance serves one worker.
use crate::{apng, codec, jpeg, search::Scorer, RGBA};
use std::cell::RefCell;

enum Conversion {
    Webp(crate::webp::lab::Encoder),
    Avif(crate::avif::lab::Encoder),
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
    width: usize,
    height: usize,
    animation: Option<apng::Timing>,
    photo: Option<Photo>,
    conversion: Option<Conversion>,
    scorer: Option<Scorer>,
    palette: Vec<RGBA>,
    indices: Vec<u8>,
    file: Vec<u8>,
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
                let (e, w, h) = crate::webp::lab::Encoder::new(&s.input)?;
                (Conversion::Webp(e), w, h)
            } else {
                let (e, w, h) = crate::avif::lab::Encoder::new(&s.input)?;
                (Conversion::Avif(e), w, h)
            };
            s.input = Vec::new();
            s.width = w;
            s.height = h;
            s.conversion = Some(encoder);
            return Ok(copy + photo as u32);
        }
        if photo {
            let p = jpeg::decode(&s.input)?;
            s.width = p.width;
            s.height = p.height;
            s.photo = Some(Photo {
                samples: if p.gray {
                    p.pixels.iter().map(|c| c.r).collect()
                } else {
                    p.pixels.iter().flat_map(|c| [c.r, c.g, c.b]).collect()
                },
                components: if p.gray { 1 } else { 3 },
                icc: p.icc.filter(|icc| !jpeg::is_srgb(icc)),
                exif: (p.orientation != 1).then(|| jpeg::orientation_exif(p.orientation)),
            });
            // The scorer owns its reference. Release RGBA and the original
            // bitstream before the first JPEG candidate is encoded.
            s.scorer = Some(Scorer::new(&p.pixels, s.width, s.height)?);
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
        if s.photo.is_none() {
            s.palette.resize(256, RGBA::default());
            s.indices.resize(s.pixels.len(), 0);
        }
        Ok(photo as u32)
    })
}

impl Session {
    fn score(&mut self, candidate: &[RGBA]) -> Result<f64, codec::Error> {
        let (w, h) = (self.width, self.height);
        let count = if self.animation.is_some() { self.pixels.len() } else { w * h };
        if candidate.len() != count {
            return Err("wrong pixel count".into());
        }
        if self.animation.is_some() {
            let mut worst = 100f64;
            for (a, b) in self.pixels.chunks_exact(w * h).zip(candidate.chunks_exact(w * h)) {
                worst = worst.min(crate::search::score(a, b, w, h)?);
            }
            return Ok(worst);
        }
        if self.scorer.is_none() {
            self.scorer = Some(Scorer::new(&self.pixels, w, h)?);
            // The guest already has its copy for palette search.
            self.pixels = Vec::new();
        }
        self.scorer.as_ref().unwrap().score(candidate)
    }
}

#[no_mangle]
pub fn score_png(colors: usize) -> f64 {
    attempt(|s| {
        let palette = &s.palette[..colors];
        let pixels = s.indices.iter().map(|&i| palette[i as usize]).collect::<Vec<_>>();
        s.score(&pixels)
    })
}

#[no_mangle]
pub fn encode_png(colors: usize) -> usize {
    with(|s| {
        let palette = &s.palette[..colors];
        s.file = match &s.animation {
            Some(timing) => apng::encode(palette, &s.indices, s.width, s.height, timing),
            None => codec::encode_palette(palette, &s.indices, s.width, s.height),
        };
        s.file.len()
    })
}

#[no_mangle]
pub fn optimize(original: bool) -> usize {
    attempt(|s| {
        let png = if original { &s.input } else { &s.saved };
        s.saved = codec::with_chunks(&codec::optimize(png)?, &codec::color_chunks(&s.input));
        Ok(s.saved.len())
    })
}

#[no_mangle]
pub fn trial(quality: u32) -> f64 {
    attempt(|s| {
        if let Some(encoder) = &s.conversion {
            let (file, score) = match encoder {
                Conversion::Webp(e) => e.trial(quality)?,
                Conversion::Avif(e) => e.trial(quality)?,
            };
            s.file = file;
            return Ok(score);
        }
        let p = s.photo.as_ref().unwrap();
        let options = mozjpeg::Options {
            quality: quality as u8, quant_table: Some(2), full_chroma: false, progressive: true,
        };
        s.file = mozjpeg::encode(
            &p.samples, s.width, s.height, p.components, &options,
            p.icc.as_deref(), p.exif.as_deref(),
        )?;
        s.score(&jpeg::decode(&s.file)?.pixels)
    })
}

#[no_mangle]
pub fn save() {
    with(|s| std::mem::swap(&mut s.file, &mut s.saved));
}

// Verification reopens the final encoded file, independently of candidate scores.
#[no_mangle]
pub fn verify(len: usize) -> f64 {
    attempt(|s| {
        let (pixels, w, h) = if s.photo.is_some() {
            let p = jpeg::decode(&s.file[..len])?;
            (p.pixels, p.width, p.height)
        } else if s.animation.is_some() {
            let a = apng::decode(&s.file[..len])?;
            (a.pixels, a.width, a.height)
        } else {
            let p = codec::decode(&s.file[..len])?;
            (p.pixels, p.width, p.height)
        };
        if (w, h) != (s.width, s.height) {
            return Err("dimensions changed".into());
        }
        s.score(&pixels)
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
access!(size, s, s.file.len());
access!(output, s, s.saved.as_ptr());
access!(output_len, s, s.saved.len());
access!(error, s, s.error.as_ptr());
access!(error_len, s, s.error.len());
