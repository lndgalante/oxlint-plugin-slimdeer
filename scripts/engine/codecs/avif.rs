// One libaom encode and the score of its reconstructed samples. The
// guest chooses every quality and decides which file to keep.
use super::*;
use std::cell::RefCell;
use std::collections::HashMap;

pub(crate) struct Encoder {
    source: Source,
    cache: RefCell<HashMap<(u32, u8, Option<u8>), (Vec<u8>, f64)>>,
}

impl Encoder {
    pub(crate) fn new(bytes: &[u8]) -> Result<(Self, usize, usize), Error> {
        let (pixels, w, h, color, _) = decode(bytes)?;
        let source = Source::new(&pixels, w, h, color, w * h <= SMALL_PIXELS)?;
        Ok((Encoder { source, cache: RefCell::new(HashMap::new()) }, w, h))
    }

    pub(crate) fn trial(&self, quality: u32, setting: u32) -> Result<(Vec<u8>, f64), Error> {
        let options = match setting {
            0 => SEARCH,
            1 => FINAL,
            2..=4 if self.source.w * self.source.h <= SMALL_PIXELS => SMALL_SETTINGS[(setting - 1) as usize],
            _ => return Err("invalid AVIF setting".into()),
        };
        let has_alpha = match options.depth {
            8 => self.source.alpha8.is_some(),
            _ => self.source.alpha10.is_some(),
        };
        // IQ_QUANTIZER maps multiple qualities to the same libaom quantizer;
        // deduplicate identical `(setting, color_q, alpha_q)` encodes.
        let key = (
            setting,
            IQ_QUANTIZER[quality as usize],
            has_alpha.then(|| linear_quantizer(quality)),
        );
        if let Some(hit) = self.cache.borrow().get(&key) {
            return Ok(hit.clone());
        }
        let (attempt, shown) = self.source.encode(options, quality)?;
        let score = self.source.scorer.score(&shown)?;
        let result = (attempt.file, score);
        self.cache.borrow_mut().insert(key, result.clone());
        Ok(result)
    }
}
