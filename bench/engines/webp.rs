// Compiled inside the pinned webp module. Each call encodes exactly one
// quality requested by the guest. 101 selects lossless WebP for PNG inputs.
use super::*;

pub(crate) struct Encoder {
    lossy: Lossies,
    png: Option<Vec<RGBA>>,
    icc: Option<Vec<u8>>,
    w: usize,
    h: usize,
}

impl Encoder {
    pub(crate) fn new(bytes: &[u8]) -> Result<(Self, usize, usize), Error> {
        let photo = crate::jpeg::is_jpeg(bytes);
        let (pixels, w, h, icc) = if photo {
            let p = crate::jpeg::decode(bytes)?;
            let (rgba, w, h) = crate::jpeg::oriented(p.pixels, p.width, p.height, p.orientation);
            (rgba, w, h, p.icc.filter(|i| !crate::jpeg::is_srgb(i)))
        } else {
            let icc = icc_profile(bytes)?;
            let p = codec::decode(bytes)?;
            (p.pixels, p.width, p.height, icc)
        };
        let options = WebpOptions::default();
        let effort = if w * h > PARALLEL_PIXELS { options.large_alpha_effort } else { options.method };
        let lossy = Lossies::new(&pixels, w, h, options, effort)?;
        let png = (!photo).then_some(pixels);
        Ok((Encoder { lossy, png, icc, w, h }, w, h))
    }

    pub(crate) fn trial(&self, quality: u32) -> Result<(Vec<u8>, f64), Error> {
        let (file, score) = if quality == 101 {
            let pixels = self.png.as_ref().ok_or("missing lossless WebP pixels")?;
            let file = libwebp::encode_lossless(pixels.as_bytes(), self.w, self.h, 6)?;
            let score = self.lossy.scorer.score(libwebp::decode(&file)?.rgba.as_rgba())?;
            (file, score)
        } else {
            let trial = self.lossy.tries(&[quality], tuning(&self.lossy.options))?.remove(0);
            let trial = self.lossy.finished(trial);
            (trial.file, trial.score)
        };
        let result = match &self.icc {
            Some(icc) => with_icc(&file, icc, self.w, self.h),
            None => file,
        };
        Ok((result, score))
    }
}
