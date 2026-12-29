// One WebP candidate per call. The same perceptual reference serves lossy,
// palette and lossless encodes. Only PNG sources need an RGBA buffer.
use super::*;

pub(crate) struct Encoder {
    lossy: Lossies,
    pub(crate) png: Vec<RGBA>,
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
        // Method 6 includes libwebp's most expensive alpha search. Use
        // its large-image effort for this plane even on smaller files.
        let effort = options.large_alpha_effort;
        let lossy = Lossies::new(&pixels, w, h, options, effort)?;
        let png = if photo { Vec::new() } else { pixels };
        Ok((Encoder { lossy, png, icc, w, h }, w, h))
    }

    // Every lossy file includes these chunks, even at quality zero.
    pub(crate) fn minimum(&self) -> usize {
        // RIFF header, VP8 chunk header and frame header. With alpha
        // there must also be a VP8X chunk before the ALPH chunk.
        12 + 8 + 10 + self.lossy.alpha.as_ref().map_or(0, |chunk| 18 + chunk.len())
    }

    pub(crate) fn score_indexed(&self, palette: &[RGBA], indices: &[u8]) -> Result<f64, Error> {
        self.lossy.scorer.score_indexed(palette, indices)
    }

    fn profile(&self, file: Vec<u8>) -> Vec<u8> {
        match &self.icc {
            Some(icc) => with_icc(&file, icc, self.w, self.h),
            None => file,
        }
    }

    pub(crate) fn lossless(&self, pixels: &[RGBA]) -> Result<Vec<u8>, Error> {
        if pixels.len() != self.w * self.h {
            return Err("wrong lossless WebP pixel count".into());
        }
        // VP8L level 4 is a useful compromise for repeated palette trials.
        Ok(self.profile(libwebp::encode_lossless(pixels.as_bytes(), self.w, self.h, 4)?))
    }

    pub(crate) fn trial(&self, quality: u32) -> Result<(Vec<u8>, f64), Error> {
        let trial = self
            .lossy
            .tries(&[quality], tuning(&self.lossy.options))?
            .pop()
            .ok_or("no WebP trial")?;
        let trial = self.lossy.finished(trial);
        Ok((self.profile(trial.file), trial.score))
    }
}
