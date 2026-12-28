// One libaom encode and the score of its reconstructed samples. The
// guest chooses every quality and decides which file to keep.
use super::*;

pub(crate) struct Encoder(Source);

impl Encoder {
    pub(crate) fn new(bytes: &[u8]) -> Result<(Self, usize, usize), Error> {
        let (pixels, w, h, color, _) = decode(bytes)?;
        let source = Source::new(&pixels, w, h, color, false)?;
        Ok((Encoder(source), w, h))
    }

    pub(crate) fn trial(&self, quality: u32) -> Result<(Vec<u8>, f64), Error> {
        let (attempt, shown) = self.0.encode(SEARCH, quality)?;
        Ok((attempt.file, self.0.scorer.score(&shown)?))
    }
}
