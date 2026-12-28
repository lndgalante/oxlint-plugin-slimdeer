// One libaom encode and the score of its reconstructed samples. The
// guest chooses every quality and decides which file to keep.
use super::*;

pub(crate) struct Encoder(Source);

impl Encoder {
    pub(crate) fn new(bytes: &[u8]) -> Result<(Self, usize, usize), Error> {
        let (pixels, w, h, color, _) = decode(bytes)?;
        let source = Source::new(&pixels, w, h, color, w * h <= SMALL_PIXELS)?;
        Ok((Encoder(source), w, h))
    }

    pub(crate) fn trial(&self, quality: u32, setting: u32) -> Result<(Vec<u8>, f64), Error> {
        let options = match setting {
            0 => SEARCH,
            1 => FINAL,
            2..=4 if self.0.w * self.0.h <= SMALL_PIXELS => SMALL_SETTINGS[(setting - 1) as usize],
            _ => return Err("invalid AVIF setting".into()),
        };
        let (attempt, shown) = self.0.encode(options, quality)?;
        Ok((attempt.file, self.0.scorer.score(&shown)?))
    }
}
