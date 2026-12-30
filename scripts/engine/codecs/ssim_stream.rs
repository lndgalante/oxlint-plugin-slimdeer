//! Cascaded row-streaming WASM SIMD128 SSIMULACRA2 scorer.
//!
//! Streams all 6 pyramid scales in 4-row batches directly from zero-copy input
//! slices (RGB, Gray, RGBA, or 256-entry Indexed), eliminating full-image
//! float planes (~14 MiB peak working memory at 24 MP vs ~1,300 MiB) while
//! skipping every `(channel, scale)` term whose SSIMULACRA2 weight is zero.

use crate::RGBA;

#[cfg(target_arch = "wasm32")]
use core::arch::wasm32::*;

const NUM_SCALES: usize = 6;
const PAD: usize = 12;
const K_C2: f32 = 0.0009;
const SMALL_SIDE: usize = 256;

/// Captured sRGB u8 -> linear f32 LUT (exact match to fast-ssim2 / libjxl).
#[rustfmt::skip]
const LINEAR_LUT_U8: [f32; 256] = [
    f32::from_bits(0x00000000), f32::from_bits(0x399f22b4), f32::from_bits(0x3a1f22b4), f32::from_bits(0x3a6eb40f),
    f32::from_bits(0x3a9f22b4), f32::from_bits(0x3ac6eb61), f32::from_bits(0x3aeeb40f), f32::from_bits(0x3b0b3e5e),
    f32::from_bits(0x3b1f22b4), f32::from_bits(0x3b33070b), f32::from_bits(0x3b46eb61), f32::from_bits(0x3b5b51a9),
    f32::from_bits(0x3b70f162), f32::from_bits(0x3b83e19c), f32::from_bits(0x3b8fe5e5), f32::from_bits(0x3b9c87ce),
    f32::from_bits(0x3ba9c98d), f32::from_bits(0x3bb7ad51), f32::from_bits(0x3bc6353a), f32::from_bits(0x3bd5635b),
    f32::from_bits(0x3be539ca), f32::from_bits(0x3bf5ba84), f32::from_bits(0x3c0373c5), f32::from_bits(0x3c0c6165),
    f32::from_bits(0x3c15a71b), f32::from_bits(0x3c1f45d7), f32::from_bits(0x3c293e86), f32::from_bits(0x3c339212),
    f32::from_bits(0x3c3e4163), f32::from_bits(0x3c494d5d), f32::from_bits(0x3c54b6de), f32::from_bits(0x3c607ec9),
    f32::from_bits(0x3c6ca5f0), f32::from_bits(0x3c792d30), f32::from_bits(0x3c830aae), f32::from_bits(0x3c89afa2),
    f32::from_bits(0x3c9085de), f32::from_bits(0x3c978dc6), f32::from_bits(0x3c9ec7c0), f32::from_bits(0x3ca63430),
    f32::from_bits(0x3cadd379), f32::from_bits(0x3cb5a5fb), f32::from_bits(0x3cbdac1a), f32::from_bits(0x3cc5e632),
    f32::from_bits(0x3cce54a3), f32::from_bits(0x3cd6f7ca), f32::from_bits(0x3cdfd005), f32::from_bits(0x3ce8ddae),
    f32::from_bits(0x3cf22123), f32::from_bits(0x3cfb9ab9), f32::from_bits(0x3d02a565), f32::from_bits(0x3d0798d8),
    f32::from_bits(0x3d0ca7e2), f32::from_bits(0x3d11d2aa), f32::from_bits(0x3d171961), f32::from_bits(0x3d1c7c2d),
    f32::from_bits(0x3d21fb38), f32::from_bits(0x3d2796af), f32::from_bits(0x3d2d4eb9), f32::from_bits(0x3d332380),
    f32::from_bits(0x3d39152a), f32::from_bits(0x3d3f23e4), f32::from_bits(0x3d454fd2), f32::from_bits(0x3d4b991e),
    f32::from_bits(0x3d51ffee), f32::from_bits(0x3d588469), f32::from_bits(0x3d5f26b9), f32::from_bits(0x3d65e702),
    f32::from_bits(0x3d6cc567), f32::from_bits(0x3d73c212), f32::from_bits(0x3d7add2a), f32::from_bits(0x3d810b69),
    f32::from_bits(0x3d84b795), f32::from_bits(0x3d887331), f32::from_bits(0x3d8c3e4b), f32::from_bits(0x3d9018f8),
    f32::from_bits(0x3d940347), f32::from_bits(0x3d97fd4c), f32::from_bits(0x3d9c0719), f32::from_bits(0x3da020be),
    f32::from_bits(0x3da44a4f), f32::from_bits(0x3da883da), f32::from_bits(0x3daccd74), f32::from_bits(0x3db1272b),
    f32::from_bits(0x3db59114), f32::from_bits(0x3dba0b3d), f32::from_bits(0x3dbe95b6), f32::from_bits(0x3dc33093),
    f32::from_bits(0x3dc7dbe5), f32::from_bits(0x3dcc97b9), f32::from_bits(0x3dd1641f), f32::from_bits(0x3dd6412d),
    f32::from_bits(0x3ddb2ef2), f32::from_bits(0x3de02d79), f32::from_bits(0x3de53cd6), f32::from_bits(0x3dea5d19),
    f32::from_bits(0x3def8e55), f32::from_bits(0x3df4d095), f32::from_bits(0x3dfa23ea), f32::from_bits(0x3dff8863),
    f32::from_bits(0x3e027f08), f32::from_bits(0x3e054281), f32::from_bits(0x3e080ea4), f32::from_bits(0x3e0ae378),
    f32::from_bits(0x3e0dc106), f32::from_bits(0x3e10a754), f32::from_bits(0x3e13966c), f32::from_bits(0x3e168e52),
    f32::from_bits(0x3e198f11), f32::from_bits(0x3e1c98ad), f32::from_bits(0x3e1fab31), f32::from_bits(0x3e22c6a2),
    f32::from_bits(0x3e25eb08), f32::from_bits(0x3e29186a), f32::from_bits(0x3e2c4ed0), f32::from_bits(0x3e2f8e42),
    f32::from_bits(0x3e32d6c6), f32::from_bits(0x3e362861), f32::from_bits(0x3e39831f), f32::from_bits(0x3e3ce704),
    f32::from_bits(0x3e405417), f32::from_bits(0x3e43ca61), f32::from_bits(0x3e4749e5), f32::from_bits(0x3e4ad2b0),
    f32::from_bits(0x3e4e64c3), f32::from_bits(0x3e52002b), f32::from_bits(0x3e55a4e8), f32::from_bits(0x3e595306),
    f32::from_bits(0x3e5d0a89), f32::from_bits(0x3e60cb7c), f32::from_bits(0x3e6495df), f32::from_bits(0x3e6869be),
    f32::from_bits(0x3e6c471e), f32::from_bits(0x3e702e08), f32::from_bits(0x3e741e7e), f32::from_bits(0x3e78188b),
    f32::from_bits(0x3e7c1c34), f32::from_bits(0x3e8014bf), f32::from_bits(0x3e82203a), f32::from_bits(0x3e84308c),
    f32::from_bits(0x3e8645b9), f32::from_bits(0x3e885fc3), f32::from_bits(0x3e8a7eb0), f32::from_bits(0x3e8ca282),
    f32::from_bits(0x3e8ecb3d), f32::from_bits(0x3e90f8e0), f32::from_bits(0x3e932b73), f32::from_bits(0x3e9562f8),
    f32::from_bits(0x3e979f70), f32::from_bits(0x3e99e0e0), f32::from_bits(0x3e9c274d), f32::from_bits(0x3e9e72b8),
    f32::from_bits(0x3ea0c321), f32::from_bits(0x3ea31892), f32::from_bits(0x3ea57308), f32::from_bits(0x3ea7d28a),
    f32::from_bits(0x3eaa3718), f32::from_bits(0x3eaca0b8), f32::from_bits(0x3eaf0f6a), f32::from_bits(0x3eb18333),
    f32::from_bits(0x3eb3fc16), f32::from_bits(0x3eb67a17), f32::from_bits(0x3eb8fd34), f32::from_bits(0x3ebb8578),
    f32::from_bits(0x3ebe12df), f32::from_bits(0x3ec0a570), f32::from_bits(0x3ec33d2b), f32::from_bits(0x3ec5da15),
    f32::from_bits(0x3ec87c30), f32::from_bits(0x3ecb2383), f32::from_bits(0x3ecdd009), f32::from_bits(0x3ed081cb),
    f32::from_bits(0x3ed338cc), f32::from_bits(0x3ed5f50a), f32::from_bits(0x3ed8b68a), f32::from_bits(0x3edb7d53),
    f32::from_bits(0x3ede4964), f32::from_bits(0x3ee11ac1), f32::from_bits(0x3ee3f16b), f32::from_bits(0x3ee6cd67),
    f32::from_bits(0x3ee9aeb5), f32::from_bits(0x3eec955d), f32::from_bits(0x3eef815d), f32::from_bits(0x3ef272bb),
    f32::from_bits(0x3ef56976), f32::from_bits(0x3ef86593), f32::from_bits(0x3efb6716), f32::from_bits(0x3efe6e01),
    f32::from_bits(0x3f00bd2c), f32::from_bits(0x3f02460d), f32::from_bits(0x3f03d1a5), f32::from_bits(0x3f055ff8),
    f32::from_bits(0x3f06f106), f32::from_bits(0x3f0884d0), f32::from_bits(0x3f0a1b56), f32::from_bits(0x3f0bb49b),
    f32::from_bits(0x3f0d50a0), f32::from_bits(0x3f0eef68), f32::from_bits(0x3f1090f1), f32::from_bits(0x3f12353e),
    f32::from_bits(0x3f13dc52), f32::from_bits(0x3f15862b), f32::from_bits(0x3f1732ce), f32::from_bits(0x3f18e238),
    f32::from_bits(0x3f1a9470), f32::from_bits(0x3f1c4972), f32::from_bits(0x3f1e0142), f32::from_bits(0x3f1fbbe0),
    f32::from_bits(0x3f21794f), f32::from_bits(0x3f23398f), f32::from_bits(0x3f24fca0), f32::from_bits(0x3f26c288),
    f32::from_bits(0x3f288b42), f32::from_bits(0x3f2a56d4), f32::from_bits(0x3f2c253d), f32::from_bits(0x3f2df680),
    f32::from_bits(0x3f2fca9d), f32::from_bits(0x3f31a197), f32::from_bits(0x3f337b6c), f32::from_bits(0x3f355820),
    f32::from_bits(0x3f3737b2), f32::from_bits(0x3f391a26), f32::from_bits(0x3f3aff7c), f32::from_bits(0x3f3ce7b3),
    f32::from_bits(0x3f3ed2d1), f32::from_bits(0x3f40c0d4), f32::from_bits(0x3f42b1be), f32::from_bits(0x3f44a58f),
    f32::from_bits(0x3f469c4c), f32::from_bits(0x3f4895f1), f32::from_bits(0x3f4a9283), f32::from_bits(0x3f4c9202),
    f32::from_bits(0x3f4e946f), f32::from_bits(0x3f5099cc), f32::from_bits(0x3f52a21a), f32::from_bits(0x3f54ad59),
    f32::from_bits(0x3f56bb8a), f32::from_bits(0x3f58ccb2), f32::from_bits(0x3f5ae0ce), f32::from_bits(0x3f5cf7e1),
    f32::from_bits(0x3f5f11ed), f32::from_bits(0x3f612eef), f32::from_bits(0x3f634ef2), f32::from_bits(0x3f6571ec),
    f32::from_bits(0x3f6797e2), f32::from_bits(0x3f69c0d7), f32::from_bits(0x3f6beccc), f32::from_bits(0x3f6e1bc1),
    f32::from_bits(0x3f704db8), f32::from_bits(0x3f7282b1), f32::from_bits(0x3f74baad), f32::from_bits(0x3f76f5b0),
    f32::from_bits(0x3f7933b7), f32::from_bits(0x3f7b74c7), f32::from_bits(0x3f7db8df), f32::from_bits(0x3f800000),
];

/// SSIMULACRA2 weight table: `((c * 6 + scale) * 2 + norm) * 3 + metric`.
const WEIGHT: [f64; 108] = [
    0.0, 0.000_737_660_670_740_658_6, 0.0, 0.0, 0.000_779_348_168_286_730_9, 0.0,
    0.0, 0.000_437_115_573_010_737_9, 0.0, 1.104_172_642_665_734_6, 0.000_662_848_341_292_71, 0.000_152_316_327_837_187_52,
    0.0, 0.001_640_643_745_659_975_4, 0.0, 1.842_245_552_053_929_8, 11.441_172_603_757_666, 0.0,
    0.000_798_910_943_601_516_3, 0.000_176_816_438_078_653, 0.0, 1.878_759_497_954_638_7, 10.949_069_906_051_42, 0.0,
    0.000_728_934_699_150_807_2, 0.967_793_708_062_683_3, 0.0, 0.000_140_034_242_854_358_84, 0.998_176_697_785_496_7, 0.000_319_497_559_344_350_53,
    0.000_455_099_211_379_206_3, 0.0, 0.0, 0.001_364_876_616_324_339_8, 0.0, 0.0,
    0.0, 0.0, 0.0, 7.466_890_328_078_848, 0.0, 17.445_833_984_131_262,
    0.000_623_560_163_404_146_6, 0.0, 0.0, 6.683_678_146_179_332, 0.000_377_244_079_796_112_96, 1.027_889_937_768_264,
    225.205_153_008_492_74, 0.0, 0.0, 19.213_238_186_143_016, 0.001_140_152_458_661_836_1, 0.001_237_755_635_509_985,
    176.393_175_984_506_94, 0.0, 0.0, 24.433_009_998_704_76, 0.285_208_026_121_177_57, 0.000_448_543_692_383_340_8,
    0.0, 0.0, 0.0, 34.779_063_444_837_72, 44.835_625_328_877_896, 0.0,
    0.0, 0.0, 0.0, 0.0, 0.0, 0.0,
    0.0, 0.000_868_055_657_329_169_8, 0.0, 0.0, 0.0, 0.0,
    0.0, 0.000_531_319_187_435_874_7, 0.0, 0.000_165_338_141_613_791_12, 0.0, 0.0,
    0.0, 0.0, 0.0, 0.000_417_917_180_325_133_6, 0.001_729_082_823_472_283_3, 0.0,
    0.002_082_700_584_663_643_7, 0.0, 0.0, 8.826_982_764_996_862, 23.192_433_439_989_26, 0.0,
    95.108_049_881_108_6, 0.986_397_803_440_068_2, 0.983_438_279_246_535_3, 0.001_228_640_504_827_849_3, 171.266_725_589_730_7, 0.980_785_887_243_537_9,
    0.0, 0.0, 0.0, 0.000_513_006_458_899_067_9, 0.0, 0.000_108_540_578_584_115_37,
];

// Opsin absorbance matrix constants (exact match to fast-ssim2 / libjxl).
const M00: f32 = 0.30;
const M01: f32 = 1.0 - 0.078 - 0.30;
const M02: f32 = 0.078;
const M10: f32 = 0.23;
const M11: f32 = 1.0 - 0.078 - 0.23;
#[cfg(not(target_arch = "wasm32"))] // M02 here
const M12: f32 = 0.078;
const M20: f32 = 0.243_422_69;
const M21: f32 = 0.204_767_45;
const M22: f32 = 1.0 - M20 - M21;
const BIAS: f32 = 0.003_793_073_4;
const NEG_CBRT_BIAS: f32 = f32::from_bits(0xbe1f_b275);

#[derive(Clone, Copy)]
pub(crate) enum ImageInput<'a> {
    Rgb(&'a [u8]),
    Gray(&'a [u8]),
    Rgba(&'a [RGBA]),
    Indexed { palette: &'a [RGBA], indices: &'a [u8] },
}

impl ImageInput<'_> {
    fn has_alpha(&self) -> bool {
        match *self {
            ImageInput::Rgb(_) | ImageInput::Gray(_) => false,
            ImageInput::Rgba(px) => px.iter().any(|p| p.a < 255),
            ImageInput::Indexed { palette, .. } => palette.iter().any(|p| p.a < 255),
        }
    }
}

#[allow(dead_code)]
pub(crate) enum OwnedImage {
    Rgb(Vec<u8>),
    Gray(Vec<u8>),
    Rgba(Vec<RGBA>),
}

impl OwnedImage {
    pub(crate) fn from_rgba(pixels: &[RGBA]) -> Self {
        if pixels.iter().all(|p| p.a == 255) {
            let mut rgb = Vec::with_capacity(pixels.len() * 3);
            for p in pixels {
                rgb.push(p.r);
                rgb.push(p.g);
                rgb.push(p.b);
            }
            OwnedImage::Rgb(rgb)
        } else {
            OwnedImage::Rgba(pixels.to_vec())
        }
    }

    pub(crate) fn as_input(&self) -> ImageInput<'_> {
        match self {
            OwnedImage::Rgb(b) => ImageInput::Rgb(b),
            OwnedImage::Gray(b) => ImageInput::Gray(b),
            OwnedImage::Rgba(p) => ImageInput::Rgba(p),
        }
    }
}

pub(crate) fn enlargement(w: usize, h: usize) -> usize {
    let mut factor = 1;
    while w.max(h) * factor < SMALL_SIDE && factor < 8 {
        factor *= 2;
    }
    factor
}

#[inline(always)]
fn reflect_index(i: usize, n: usize) -> usize {
    if n <= 1 {
        return 0;
    }
    let period = 2 * (n - 1);
    let mut k = i % period;
    if k >= n {
        k = period - k;
    }
    k
}

/// Exact rational-polynomial sRGB EOTF matching `linear-srgb 0.6.12` (used for alpha blending).
#[inline]
fn srgb_to_linear_f32(gamma: f32) -> f32 {
    const SRGB_THRESHOLD: f32 = 0.039_293_37;
    const LINEAR_SCALE: f32 = 1.0 / 12.92;
    const P: [f64; 5] = [
        1.672_814_6e-2_f32 as f64,
        8.089_536_4e-1_f32 as f64,
        1.288_439_66e1_f32 as f64,
        6.854_374_7e1_f32 as f64,
        8.224_625_4e1_f32 as f64,
    ];
    const Q: [f64; 5] = [
        2.003_807_83e1_f32 as f64,
        9.681_468_2e1_f32 as f64,
        5.377_303_3e1_f32 as f64,
        -7.125_638_f32 as f64,
        1.0,
    ];
    let g = gamma.clamp(0.0, 1.0);
    if g <= SRGB_THRESHOLD {
        return g * LINEAR_SCALE;
    }
    let x = g as f64;
    let yp = (((P[4] * x + P[3]) * x + P[2]) * x + P[1]) * x + P[0];
    let yq = (((Q[4] * x + Q[3]) * x + Q[2]) * x + Q[1]) * x + Q[0];
    (yp / yq) as f32
}

#[inline(always)]
fn fma_f32(a: f32, b: f32, c: f32) -> f32 {
    (a as f64 * b as f64 + c as f64) as f32
}

#[cfg(not(target_arch = "wasm32"))]
#[inline]
fn cube_root_and_add_scalar(x: f32) -> f32 {
    const K_EXP_BIAS: i32 = 0x5480_0000;
    const K_EXP_MUL: i32 = 0x002a_aaaa;
    const K1_3: f32 = 1.0 / 3.0;
    const K4_3: f32 = 4.0 / 3.0;

    let xa = x.max(0.0);
    let xa_3 = K1_3 * xa;
    let m1 = xa.to_bits() as i32;
    let m2 = if m1 == 0 {
        0
    } else {
        K_EXP_BIAS.wrapping_sub((m1 >> 23).wrapping_mul(K_EXP_MUL))
    };
    let mut r = f32::from_bits(m2 as u32);
    for _ in 0..3 {
        let r2 = r * r;
        r = fma_f32(-xa_3, r2 * r2, K4_3 * r);
    }
    let r2 = r * r;
    r = fma_f32(K1_3, fma_f32(-xa, r2 * r2, r), r);
    let r2 = r * r;
    fma_f32(r2, xa, NEG_CBRT_BIAS)
}

/// One pixel, through the same packed operations as a row (see `demote_pair`).
#[cfg(target_arch = "wasm32")]
fn linear_rgb_to_xyb(r: f32, g: f32, b: f32) -> [f32; 3] {
    unsafe { linear_rgb_to_xyb_v128(f32x4_splat(r), f32x4_splat(g), f32x4_splat(b)).map(|v| f32x4_extract_lane::<0>(v)) }
}

#[cfg(not(target_arch = "wasm32"))]
#[inline]
fn linear_rgb_to_xyb(r: f32, g: f32, b: f32) -> [f32; 3] {
    let m0 = cube_root_and_add_scalar(fma_f32(M00, r, fma_f32(M01, g, fma_f32(M02, b, BIAS))));
    let m1 = cube_root_and_add_scalar(fma_f32(M10, r, fma_f32(M11, g, fma_f32(M12, b, BIAS))));
    let m2 = cube_root_and_add_scalar(fma_f32(M20, r, fma_f32(M21, g, fma_f32(M22, b, BIAS))));
    let x = 0.5 * (m0 - m1);
    let y = 0.5 * (m0 + m1);
    [x * 14.0 + 0.42, y + 0.01, (m2 - y) + 0.55]
}

/// Compute `cube_root_and_add` for 3 channels in lockstep (`f32x4` × 3) so all three
/// Newton-Raphson dependency chains execute in parallel across wide SIMD pipelines.
#[cfg(target_arch = "wasm32")]
#[inline(always)]
unsafe fn cube_root_3ch_v128(v0: v128, v1: v128, v2: v128) -> (v128, v128, v128) {
    let zero_f = f32x4_splat(0.0);
    let k_exp_bias = i32x4_splat(0x5480_0000);
    let k_exp_mul = i32x4_splat(0x002a_aaaa);
    let k1_3_f = f32x4_splat(1.0 / 3.0);
    let k4_3_f = f32x4_splat(4.0 / 3.0);
    let k1_3_d = f64x2_splat((1.0f32 / 3.0f32) as f64);
    let neg_bias_d = f64x2_splat(NEG_CBRT_BIAS as f64);

    macro_rules! init_ch {
        ($v:expr) => {{
            let xa = f32x4_pmax($v, zero_f);
            let neg_xa_3 = f32x4_neg(f32x4_mul(k1_3_f, xa));
            let is_zero = i32x4_eq(xa, zero_f);
            let m2 = i32x4_sub(k_exp_bias, i32x4_mul(i32x4_shr(xa, 23), k_exp_mul));
            let r = v128_andnot(m2, is_zero);
            let nxa3_lo = f64x2_promote_low_f32x4(neg_xa_3);
            let nxa3_hi = f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(neg_xa_3, neg_xa_3));
            (xa, r, nxa3_lo, nxa3_hi)
        }};
    }

    let (xa0, mut r0, nxa3_0_lo, nxa3_0_hi) = init_ch!(v0);
    let (xa1, mut r1, nxa3_1_lo, nxa3_1_hi) = init_ch!(v1);
    let (xa2, mut r2, nxa3_2_lo, nxa3_2_hi) = init_ch!(v2);

    macro_rules! nr_step {
        ($r:expr, $lo:expr, $hi:expr) => {{
            let r2 = f32x4_mul($r, $r);
            let r4 = f32x4_mul(r2, r2);
            let c = f32x4_mul(k4_3_f, $r);
            let o_lo = fma_d2_to_f32($lo, f64x2_promote_low_f32x4(r4), f64x2_promote_low_f32x4(c));
            let o_hi = fma_d2_to_f32(
                $hi,
                f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(r4, r4)),
                f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(c, c)),
            );
            $r = i32x4_shuffle::<0, 1, 4, 5>(o_lo, o_hi);
        }};
    }

    for _ in 0..3 {
        nr_step!(r0, nxa3_0_lo, nxa3_0_hi);
        nr_step!(r1, nxa3_1_lo, nxa3_1_hi);
        nr_step!(r2, nxa3_2_lo, nxa3_2_hi);
    }

    macro_rules! finish_ch {
        ($r:expr, $xa:expr) => {{
            let r2 = f32x4_mul($r, $r);
            let r4 = f32x4_mul(r2, r2);
            let neg_xa = f32x4_neg($xa);
            let nxa_lo = f64x2_promote_low_f32x4(neg_xa);
            let nxa_hi = f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(neg_xa, neg_xa));
            let r_lo = f64x2_promote_low_f32x4($r);
            let r_hi = f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>($r, $r));
            let d_lo = fma_d2(nxa_lo, f64x2_promote_low_f32x4(r4), r_lo);
            let d_hi = fma_d2(nxa_hi, f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(r4, r4)), r_hi);
            let rn_lo = fma_d2_to_f32(k1_3_d, d_lo, r_lo);
            let rn_hi = fma_d2_to_f32(k1_3_d, d_hi, r_hi);
            let rf = i32x4_shuffle::<0, 1, 4, 5>(rn_lo, rn_hi);
            let rf2 = f32x4_mul(rf, rf);
            let o_lo = fma_d2_to_f32(f64x2_promote_low_f32x4(rf2), f64x2_neg(nxa_lo), neg_bias_d);
            let o_hi = fma_d2_to_f32(
                f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(rf2, rf2)),
                f64x2_neg(nxa_hi),
                neg_bias_d,
            );
            i32x4_shuffle::<0, 1, 4, 5>(o_lo, o_hi)
        }};
    }

    (finish_ch!(r0, xa0), finish_ch!(r1, xa1), finish_ch!(r2, xa2))
}

#[cfg(target_arch = "wasm32")]
#[inline(always)]
unsafe fn fma_v128(a: v128, b: v128, c: v128) -> v128 {
    let lo = fma_d2_to_f32(
        f64x2_promote_low_f32x4(a),
        f64x2_promote_low_f32x4(b),
        f64x2_promote_low_f32x4(c),
    );
    let hi = fma_d2_to_f32(
        f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(a, a)),
        f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(b, b)),
        f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(c, c)),
    );
    i32x4_shuffle::<0, 1, 4, 5>(lo, hi)
}

/// Four linear RGB pixels to positive XYB.
#[cfg(target_arch = "wasm32")]
#[inline(always)]
unsafe fn linear_rgb_to_xyb_v128(rv: v128, gv: v128, bv: v128) -> [v128; 3] {
    let m00 = f64x2_splat(M00 as f64);
    let m01 = f64x2_splat(M01 as f64);
    let m02 = f64x2_splat(M02 as f64);
    let m10 = f64x2_splat(M10 as f64);
    let m11 = f64x2_splat(M11 as f64);
    let m20 = f64x2_splat(M20 as f64);
    let m21 = f64x2_splat(M21 as f64);
    let m22 = f64x2_splat(M22 as f64);
    let bias = f64x2_splat(BIAS as f64);
    let half = f32x4_splat(0.5);
    let c14 = f32x4_splat(14.0);
    let c042 = f32x4_splat(0.42);
    let c001 = f32x4_splat(0.01);
    let c055 = f32x4_splat(0.55);

    let r_lo = f64x2_promote_low_f32x4(rv);
    let g_lo = f64x2_promote_low_f32x4(gv);
    let b_lo = f64x2_promote_low_f32x4(bv);
    // M02 == M12 == 0.078: share `fma(M02, b, BIAS)` across channels 0 and 1.
    let mb01_lo = fma_d2(m02, b_lo, bias);
    let t0_lo = fma_d2_to_f32(m00, r_lo, fma_d2(m01, g_lo, mb01_lo));
    let t1_lo = fma_d2_to_f32(m10, r_lo, fma_d2(m11, g_lo, mb01_lo));
    let t2_lo = fma_d2_to_f32(m20, r_lo, fma_d2(m21, g_lo, fma_d2(m22, b_lo, bias)));

    let r_hi = f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(rv, rv));
    let g_hi = f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(gv, gv));
    let b_hi = f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(bv, bv));
    let mb01_hi = fma_d2(m02, b_hi, bias);
    let t0_hi = fma_d2_to_f32(m00, r_hi, fma_d2(m01, g_hi, mb01_hi));
    let t1_hi = fma_d2_to_f32(m10, r_hi, fma_d2(m11, g_hi, mb01_hi));
    let t2_hi = fma_d2_to_f32(m20, r_hi, fma_d2(m21, g_hi, fma_d2(m22, b_hi, bias)));

    let (c0, c1, c2) = cube_root_3ch_v128(
        i32x4_shuffle::<0, 1, 4, 5>(t0_lo, t0_hi),
        i32x4_shuffle::<0, 1, 4, 5>(t1_lo, t1_hi),
        i32x4_shuffle::<0, 1, 4, 5>(t2_lo, t2_hi),
    );

    let x = f32x4_mul(half, f32x4_sub(c0, c1));
    let y = f32x4_mul(half, f32x4_add(c0, c1));
    let ox = f32x4_add(f32x4_mul(x, c14), c042);
    let oy = f32x4_add(y, c001);
    let ob = f32x4_add(f32x4_sub(c2, y), c055);
    [ox, oy, ob]
}

/// Convert one linear RGB row (`w` pixels) into positive XYB written at `dst[c][PAD..PAD+w]`.
fn lin_row_to_xyb(lin: &[&[f32]; 3], dst: [&mut [f32]; 3], w: usize) {
    #[cfg(target_arch = "wasm32")]
    unsafe {
        let r_ptr = lin[0].as_ptr();
        let g_ptr = lin[1].as_ptr();
        let b_ptr = lin[2].as_ptr();
        let x_ptr = dst[0].as_mut_ptr().add(PAD);
        let y_ptr = dst[1].as_mut_ptr().add(PAD);
        let bb_ptr = dst[2].as_mut_ptr().add(PAD);

        let mut i = 0usize;
        let w4 = w & !3;
        while i < w4 {
            let rv = v128_load(r_ptr.add(i) as *const v128);
            let gv = v128_load(g_ptr.add(i) as *const v128);
            let bv = v128_load(b_ptr.add(i) as *const v128);

            if i > 0
                && !v128_any_true(v128_or(
                    v128_or(
                        v128_xor(rv, v128_load(r_ptr.add(i - 4) as *const v128)),
                        v128_xor(gv, v128_load(g_ptr.add(i - 4) as *const v128)),
                    ),
                    v128_xor(bv, v128_load(b_ptr.add(i - 4) as *const v128)),
                ))
            {
                v128_store(x_ptr.add(i) as *mut v128, v128_load(x_ptr.add(i - 4) as *const v128));
                v128_store(y_ptr.add(i) as *mut v128, v128_load(y_ptr.add(i - 4) as *const v128));
                v128_store(bb_ptr.add(i) as *mut v128, v128_load(bb_ptr.add(i - 4) as *const v128));
                i += 4;
                continue;
            }

            let [ox, oy, ob] = linear_rgb_to_xyb_v128(rv, gv, bv);
            v128_store(x_ptr.add(i) as *mut v128, ox);
            v128_store(y_ptr.add(i) as *mut v128, oy);
            v128_store(bb_ptr.add(i) as *mut v128, ob);

            i += 4;
        }
        while i < w {
            let p = linear_rgb_to_xyb(lin[0][i], lin[1][i], lin[2][i]);
            dst[0][PAD + i] = p[0];
            dst[1][PAD + i] = p[1];
            dst[2][PAD + i] = p[2];
            i += 1;
        }
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        for i in 0..w {
            let p = linear_rgb_to_xyb(lin[0][i], lin[1][i], lin[2][i]);
            dst[0][PAD + i] = p[0];
            dst[1][PAD + i] = p[1];
            dst[2][PAD + i] = p[2];
        }
    }
}

/// 2×2 box downsample of two linear rows (`row0`, `row1` of length `>= w + 1`,
/// with `row[w] == row[w - 1]` for odd `w`) into `out` of length `nw = w.div_ceil(2)`.
fn downsample_pair(row0: &[f32], row1: &[f32], out: &mut [f32], nw: usize) {
    #[cfg(target_arch = "wasm32")]
    unsafe {
        let q = f32x4_splat(0.25);
        let p0 = row0.as_ptr();
        let p1 = row1.as_ptr();
        let po = out.as_mut_ptr();
        let mut ox = 0usize;
        let nw4 = nw & !3;
        while ox < nw4 {
            let sx = ox * 2;
            let a0 = v128_load(p0.add(sx) as *const v128);
            let a1 = v128_load(p0.add(sx + 4) as *const v128);
            let b0 = v128_load(p1.add(sx) as *const v128);
            let b1 = v128_load(p1.add(sx + 4) as *const v128);

            let e0 = i32x4_shuffle::<0, 2, 4, 6>(a0, a1);
            let o0 = i32x4_shuffle::<1, 3, 5, 7>(a0, a1);
            let e1 = i32x4_shuffle::<0, 2, 4, 6>(b0, b1);
            let o1 = i32x4_shuffle::<1, 3, 5, 7>(b0, b1);

            let s = f32x4_add(f32x4_add(f32x4_add(e0, o0), e1), o1);
            v128_store(po.add(ox) as *mut v128, f32x4_mul(s, q));
            ox += 4;
        }
        while ox < nw {
            let sx = ox * 2;
            out[ox] = ((row0[sx] + row0[sx + 1]) + row1[sx] + row1[sx + 1]) * 0.25;
            ox += 1;
        }
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        for ox in 0..nw {
            let sx = ox * 2;
            out[ox] = ((row0[sx] + row0[sx + 1]) + row1[sx] + row1[sx + 1]) * 0.25;
        }
    }
    if nw > 0 {
        out[nw] = out[nw - 1];
    }
}

/// Charalampidis recursive Gaussian (sigma = 1.5, radius = 5) coefficients,
/// matching `fast-ssim2` / `libjxl` `RecursiveGaussian` bit-for-bit.
#[derive(Clone, Copy)]
struct GaussCoeffs {
    n2: [f64; 3],
    neg_d1: [f64; 3],
    mul_in: [[f64; 4]; 3],
    mul_prev: [[f64; 4]; 3],
    mul_prev2: [[f64; 4]; 3],
}

fn gauss_coeffs_1_5() -> GaussCoeffs {
    const K_PI: f64 = 3.141592653589793238;
    let sigma = 1.5f64;
    let radius = (3.2795 * sigma + 0.2546).round();
    let pi_div_2r = K_PI / (2.0 * radius);
    let omega = [pi_div_2r, 3.0 * pi_div_2r, 5.0 * pi_div_2r];

    let p_1 = 1.0 / (0.5 * omega[0]).tan();
    let p_3 = -1.0 / (0.5 * omega[1]).tan();
    let p_5 = 1.0 / (0.5 * omega[2]).tan();

    let r_1 = p_1 * p_1 / omega[0].sin();
    let r_3 = -p_3 * p_3 / omega[1].sin();
    let r_5 = p_5 * p_5 / omega[2].sin();

    let neg_half_sigma2 = -0.5 * sigma * sigma;
    let recip_radius = 1.0 / radius;
    let rho = [
        (neg_half_sigma2 * omega[0] * omega[0]).exp() * recip_radius,
        (neg_half_sigma2 * omega[1] * omega[1]).exp() * recip_radius,
        (neg_half_sigma2 * omega[2] * omega[2]).exp() * recip_radius,
    ];

    let d_13 = p_1 * r_3 - r_1 * p_3;
    let d_35 = p_3 * r_5 - r_3 * p_5;
    let d_51 = p_5 * r_1 - r_5 * p_1;
    let recip_d13 = 1.0 / d_13;
    let zeta_15 = d_35 * recip_d13;
    let zeta_35 = d_51 * recip_d13;

    let mut a = [p_1, p_3, p_5, r_1, r_3, r_5, zeta_15, zeta_35, 1.0];
    let t = [
        a[4] * a[8] - a[5] * a[7],
        a[2] * a[7] - a[1] * a[8],
        a[1] * a[5] - a[2] * a[4],
        a[5] * a[6] - a[3] * a[8],
        a[0] * a[8] - a[2] * a[6],
        a[2] * a[3] - a[0] * a[5],
        a[3] * a[7] - a[4] * a[6],
        a[1] * a[6] - a[0] * a[7],
        a[0] * a[4] - a[1] * a[3],
    ];
    let idet = 1.0 / (a[0] * t[0] + a[1] * t[3] + a[2] * t[6]);
    for i in 0..9 {
        a[i] = t[i] * idet;
    }
    let gamma = [
        1.0,
        radius * radius - sigma * sigma,
        zeta_15 * rho[0] + zeta_35 * rho[1] + rho[2],
    ];
    let mut n2 = [0.0f64; 3];
    let mut neg_d1 = [0.0f64; 3];
    let mut mul_in = [[0.0f64; 4]; 3];
    let mut mul_prev = [[0.0f64; 4]; 3];
    let mut mul_prev2 = [[0.0f64; 4]; 3];
    for i in 0..3 {
        let beta_i = a[i * 3] * gamma[0] + a[i * 3 + 1] * gamma[1] + a[i * 3 + 2] * gamma[2];
        let n2_i = -beta_i * (omega[i] * (radius + 1.0)).cos();
        let d1_i = -2.0 * omega[i].cos();
        let d_2 = d1_i * d1_i;
        n2[i] = (n2_i as f32) as f64;
        neg_d1[i] = (-(d1_i as f32)) as f64;
        mul_prev[i] = [
            ((-d1_i) as f32) as f64,
            ((d_2 - 1.0) as f32) as f64,
            ((-d_2 * d1_i + 2.0 * d1_i) as f32) as f64,
            ((d_2 * d_2 - 3.0 * d_2 + 1.0) as f32) as f64,
        ];
        mul_prev2[i] = [
            -1.0,
            (d1_i as f32) as f64,
            ((-d_2 + 1.0) as f32) as f64,
            ((d_2 * d1_i - 2.0 * d1_i) as f32) as f64,
        ];
        mul_in[i] = [
            (n2_i as f32) as f64,
            ((-d1_i * n2_i) as f32) as f64,
            ((d_2 * n2_i - n2_i) as f32) as f64,
            ((-d_2 * d1_i * n2_i + 2.0 * d1_i * n2_i) as f32) as f64,
        ];
    }
    GaussCoeffs { n2, neg_d1, mul_in, mul_prev, mul_prev2 }
}

/// Round two `f64` lanes to `f32`, always as one packed instruction. Averaging a value with itself
/// returns it, and hides the rounding from LLVM. Without it LLVM merges neighbouring conversions and
/// then splits them into scalar ones, which are slower, and which Rosetta 2 (x64 Node on Apple
/// silicon) gets wrong: it takes `cvtss2sd x`, `movhlps x`, `cvtsd2ss x` for a round trip and drops
/// it, although `movhlps` put another value in `x`. The wrong scores called ruined images perfect.
#[cfg(target_arch = "wasm32")]
#[inline(always)]
unsafe fn demote_pair(x: v128) -> v128 {
    let y = f32x4_demote_f64x2_zero(x);
    u8x16_avgr(y, y)
}

#[cfg(target_arch = "wasm32")]
#[inline(always)]
unsafe fn fma_d2(a: v128, b: v128, c: v128) -> v128 {
    f64x2_promote_low_f32x4(demote_pair(f64x2_add(f64x2_mul(a, b), c)))
}

#[cfg(target_arch = "wasm32")]
#[inline(always)]
unsafe fn mul_f32_d2(a: v128, b: v128) -> v128 {
    f64x2_promote_low_f32x4(demote_pair(f64x2_mul(a, b)))
}

#[cfg(target_arch = "wasm32")]
#[inline(always)]
unsafe fn fma_d2_to_f32(a: v128, b: v128, c: v128) -> v128 {
    demote_pair(f64x2_add(f64x2_mul(a, b), c))
}

#[cfg(target_arch = "wasm32")]
#[inline(always)]
unsafe fn fms_d2(a: v128, b: v128, c: v128) -> v128 {
    f64x2_promote_low_f32x4(demote_pair(f64x2_sub(f64x2_mul(a, b), c)))
}

/// Horizontal FastGaussian across 2 rows in parallel (`f64x2`), matching `fast-ssim2`'s
/// exact prologue, 4-wide unrolled interior, and epilogue bit-for-bit, with zero register
/// spilling and the exact oscillator-2 (`d1[2] == 0`) fast path.
#[cfg(target_arch = "wasm32")]
#[inline]
unsafe fn horiz_blur_2rows<const HAS_B: bool>(
    gc: &GaussCoeffs,
    a0: &[f32],
    a1: &[f32],
    b0: &[f32],
    b1: &[f32],
    op0: *mut f32,
    op1: *mut f32,
    write_second: bool,
    w: usize,
) {
    let zero = f64x2_splat(0.0);
    let zero_f = f32x4_splat(0.0);
    let (mut p0, mut q0) = (zero, zero);
    let (mut p1, mut q1) = (zero, zero);
    let (mut p2_f, mut q2_f) = (zero_f, zero_f);

    let n2_0 = f64x2_splat(gc.n2[0]);
    let n2_1 = f64x2_splat(gc.n2[1]);
    let n2_2 = f64x2_splat(gc.n2[2]);
    let n2_2_f = f32x4_splat(gc.n2[2] as f32);
    let nd1_0 = f64x2_splat(gc.neg_d1[0]);
    let nd1_1 = f64x2_splat(gc.neg_d1[1]);
    let neg_one = f64x2_splat(-1.0);

    let ap0 = a0.as_ptr();
    let ap1 = a1.as_ptr();
    let bp0 = b0.as_ptr();
    let bp1 = b1.as_ptr();

    let w_i = w as isize;
    let first_aligned = 8isize.min(w_i);

    macro_rules! scalar_col {
        ($n:expr) => {{
            let loff = (6 + $n) as usize;
            let roff = (16 + $n) as usize;
            let s0 = if HAS_B { *ap0.add(loff) * *bp0.add(loff) + *ap0.add(roff) * *bp0.add(roff) } else { *ap0.add(loff) + *ap0.add(roff) };
            let s1 = if HAS_B { *ap1.add(loff) * *bp1.add(loff) + *ap1.add(roff) * *bp1.add(roff) } else { *ap1.add(loff) + *ap1.add(roff) };
            let sum = f64x2(s0 as f64, s1 as f64);

            let v0 = fma_d2(neg_one, q0, mul_f32_d2(sum, n2_0));
            q0 = p0;
            let y0f = fma_d2_to_f32(nd1_0, p0, v0);
            p0 = f64x2_promote_low_f32x4(y0f);

            let v1 = fma_d2(neg_one, q1, mul_f32_d2(sum, n2_1));
            q1 = p1;
            let y1f = fma_d2_to_f32(nd1_1, p1, v1);
            p1 = f64x2_promote_low_f32x4(y1f);

            let y2f = f32x4_sub(f32x4_mul(f32x4(s0, s1, 0.0, 0.0), n2_2_f), q2_f);
            q2_f = p2_f;
            p2_f = y2f;

            if $n >= 0 {
                let out_v = f32x4_add(y0f, f32x4_add(y1f, y2f));
                let x = $n as usize;
                *op0.add(x) = f32x4_extract_lane::<0>(out_v);
                if write_second {
                    *op1.add(x) = f32x4_extract_lane::<1>(out_v);
                }
            }
        }};
    }

    let mut n: isize = -4;
    while n < first_aligned {
        scalar_col!(n);
        n += 1;
    }

    // Split interior 4-wide loop into 64-column L1 tiles so Oscillator 1+2 (~23 regs)
    // and Oscillator 0 (~19 regs) each fit comfortably inside 32 SIMD registers without spilling.
    let fast_end = w_i - 7;
    if n < fast_end {
        let mut q0_f = demote_pair(q0);
        let mut q1_f = demote_pair(q1);
        let mi0_01_f = f32x4(gc.mul_in[0][0] as f32, gc.mul_in[0][0] as f32, gc.mul_in[0][1] as f32, gc.mul_in[0][1] as f32);
        let mi0_23_f = f32x4(gc.mul_in[0][2] as f32, gc.mul_in[0][2] as f32, gc.mul_in[0][3] as f32, gc.mul_in[0][3] as f32);
        let mi0_0 = n2_0;
        let mi0_1 = f64x2_splat(gc.mul_in[0][1]);
        let mi0_2 = f64x2_splat(gc.mul_in[0][2]);
        let mp0 = [
            f64x2_splat(gc.mul_prev[0][0]), f64x2_splat(gc.mul_prev[0][1]),
            f64x2_splat(gc.mul_prev[0][2]), f64x2_splat(gc.mul_prev[0][3]),
        ];
        let mp20_1 = f64x2_splat(gc.mul_prev2[0][1]);
        let mp20_2 = f64x2_splat(gc.mul_prev2[0][2]);
        let mp20_3 = f64x2_splat(gc.mul_prev2[0][3]);

        let mi1_01_f = f32x4(gc.mul_in[1][0] as f32, gc.mul_in[1][0] as f32, gc.mul_in[1][1] as f32, gc.mul_in[1][1] as f32);
        let mi1_23_f = f32x4(gc.mul_in[1][2] as f32, gc.mul_in[1][2] as f32, gc.mul_in[1][3] as f32, gc.mul_in[1][3] as f32);
        let mi1_0 = n2_1;
        let mi1_1 = f64x2_splat(gc.mul_in[1][1]);
        let mi1_2 = f64x2_splat(gc.mul_in[1][2]);
        let mp1 = [
            f64x2_splat(gc.mul_prev[1][0]), f64x2_splat(gc.mul_prev[1][1]),
            f64x2_splat(gc.mul_prev[1][2]), f64x2_splat(gc.mul_prev[1][3]),
        ];
        let mp21_1 = f64x2_splat(gc.mul_prev2[1][1]);
        let mp21_2 = f64x2_splat(gc.mul_prev2[1][2]);
        let mp21_3 = f64x2_splat(gc.mul_prev2[1][3]);

        // 64-column (16 × 4-col) tile buffers for pre-summed pairs (512 bytes total, L1-resident).
        let mut p01_buf = [zero_f; 16];
        let mut p23_buf = [zero_f; 16];

        while n < fast_end {
            let tile_quads = (((fast_end - n + 3) / 4) as usize).min(16);
            let tile_start = n;

            // Subpass 1: compute sums + Oscillator 1 + Oscillator 2 -> write `o1 + o2` to `op0, op1`.
            for q in 0..tile_quads {
                let col = tile_start + (q as isize) * 4;
                let loff = (6 + col) as usize;
                let roff = (16 + col) as usize;
                let (s0, s1) = if HAS_B {
                    let l0 = f32x4_mul(v128_load(ap0.add(loff) as *const v128), v128_load(bp0.add(loff) as *const v128));
                    let r0 = f32x4_mul(v128_load(ap0.add(roff) as *const v128), v128_load(bp0.add(roff) as *const v128));
                    let l1 = f32x4_mul(v128_load(ap1.add(loff) as *const v128), v128_load(bp1.add(loff) as *const v128));
                    let r1 = f32x4_mul(v128_load(ap1.add(roff) as *const v128), v128_load(bp1.add(roff) as *const v128));
                    (f32x4_add(l0, r0), f32x4_add(l1, r1))
                } else {
                    (
                        f32x4_add(v128_load(ap0.add(loff) as *const v128), v128_load(ap0.add(roff) as *const v128)),
                        f32x4_add(v128_load(ap1.add(loff) as *const v128), v128_load(ap1.add(roff) as *const v128)),
                    )
                };
                let pair01 = i32x4_shuffle::<0, 4, 1, 5>(s0, s1);
                let pair23 = i32x4_shuffle::<2, 6, 3, 7>(s0, s1);
                *p01_buf.get_unchecked_mut(q) = pair01;
                *p23_buf.get_unchecked_mut(q) = pair23;

                let c0_dup = i32x4_shuffle::<0, 1, 0, 1>(pair01, pair01);
                let c1 = f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(pair01, pair01));
                let c2 = f64x2_promote_low_f32x4(pair23);
                let c3 = f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(pair23, pair23));

                let m1_01 = f32x4_mul(c0_dup, mi1_01_f);
                let m1_23 = f32x4_mul(c0_dup, mi1_23_f);
                let o10 = fma_d2_to_f32(mp1[0], p1, f64x2_promote_low_f32x4(f32x4_sub(m1_01, q1_f)));
                let o11 = fma_d2_to_f32(mp1[1], p1, fma_d2(mp21_1, q1, fma_d2(mi1_0, c1, f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(m1_01, m1_01)))));
                let o12 = fma_d2_to_f32(mp1[2], p1, fma_d2(mp21_2, q1, fma_d2(mi1_0, c2, fma_d2(mi1_1, c1, f64x2_promote_low_f32x4(m1_23)))));
                let o13 = fma_d2_to_f32(mp1[3], p1, fma_d2(mp21_3, q1, fma_d2(mi1_0, c3, fma_d2(mi1_1, c2, fma_d2(mi1_2, c1, f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(m1_23, m1_23)))))));
                q1_f = o12;
                q1 = f64x2_promote_low_f32x4(o12);
                p1 = f64x2_promote_low_f32x4(o13);

                let c01_n2 = f32x4_mul(pair01, n2_2_f);
                let c1_n2 = i32x4_shuffle::<2, 3, 2, 3>(c01_n2, c01_n2);
                let o20 = f32x4_sub(c01_n2, q2_f);
                let o21 = f32x4_sub(c1_n2, p2_f);
                let neg_c01_n2 = f32x4_neg(c01_n2);
                let o22 = f32x4_add(fma_d2_to_f32(n2_2, c2, f64x2_promote_low_f32x4(neg_c01_n2)), q2_f);
                let o23 = f32x4_add(
                    fma_d2_to_f32(n2_2, c3, f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(neg_c01_n2, neg_c01_n2))),
                    p2_f,
                );
                q2_f = o22;
                p2_f = o23;

                let r0 = f32x4_add(o10, o20);
                let r1 = f32x4_add(o11, o21);
                let r2 = f32x4_add(o12, o22);
                let r3 = f32x4_add(o13, o23);
                let p01 = i32x4_shuffle::<0, 1, 4, 5>(r0, r1);
                let p23 = i32x4_shuffle::<0, 1, 4, 5>(r2, r3);
                let x = col as usize;
                v128_store(op0.add(x) as *mut v128, i32x4_shuffle::<0, 2, 4, 6>(p01, p23));
                if write_second {
                    v128_store(op1.add(x) as *mut v128, i32x4_shuffle::<1, 3, 5, 7>(p01, p23));
                }
            }

            // Subpass 2: Oscillator 0 -> add `o0 + (o1 + o2)` into `op0, op1` (exact bit-for-bit order).
            for q in 0..tile_quads {
                let col = tile_start + (q as isize) * 4;
                let pair01 = *p01_buf.get_unchecked(q);
                let pair23 = *p23_buf.get_unchecked(q);
                let c0_dup = i32x4_shuffle::<0, 1, 0, 1>(pair01, pair01);
                let c1 = f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(pair01, pair01));
                let c2 = f64x2_promote_low_f32x4(pair23);
                let c3 = f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(pair23, pair23));

                let m0_01 = f32x4_mul(c0_dup, mi0_01_f);
                let m0_23 = f32x4_mul(c0_dup, mi0_23_f);
                let o00 = fma_d2_to_f32(mp0[0], p0, f64x2_promote_low_f32x4(f32x4_sub(m0_01, q0_f)));
                let o01 = fma_d2_to_f32(mp0[1], p0, fma_d2(mp20_1, q0, fma_d2(mi0_0, c1, f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(m0_01, m0_01)))));
                let o02 = fma_d2_to_f32(mp0[2], p0, fma_d2(mp20_2, q0, fma_d2(mi0_0, c2, fma_d2(mi0_1, c1, f64x2_promote_low_f32x4(m0_23)))));
                let o03 = fma_d2_to_f32(mp0[3], p0, fma_d2(mp20_3, q0, fma_d2(mi0_0, c3, fma_d2(mi0_1, c2, fma_d2(mi0_2, c1, f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(m0_23, m0_23)))))));
                q0_f = o02;
                q0 = f64x2_promote_low_f32x4(o02);
                p0 = f64x2_promote_low_f32x4(o03);

                let p01 = i32x4_shuffle::<0, 1, 4, 5>(o00, o01);
                let p23 = i32x4_shuffle::<0, 1, 4, 5>(o02, o03);
                let x = col as usize;
                let cur0 = v128_load(op0.add(x) as *const v128);
                v128_store(op0.add(x) as *mut v128, f32x4_add(i32x4_shuffle::<0, 2, 4, 6>(p01, p23), cur0));
                if write_second {
                    let cur1 = v128_load(op1.add(x) as *const v128);
                    v128_store(op1.add(x) as *mut v128, f32x4_add(i32x4_shuffle::<1, 3, 5, 7>(p01, p23), cur1));
                }
            }
            n = tile_start + (tile_quads as isize) * 4;
        }
    }

    while n < w_i {
        scalar_col!(n);
        n += 1;
    }
}


/// Horizontal FastGaussian across 4 rows in parallel (two interleaved `f64x2` row-pairs),
/// matching `horiz_blur_2rows` / `fast-ssim2` bit-for-bit while hiding the 2-FMA
/// loop-carried recurrence latency with 2× ILP and sharing all polynomial constants.
#[cfg(target_arch = "wasm32")]
#[inline]
unsafe fn horiz_blur_4rows_exact<const HAS_B: bool, const WRITE_FOURTH: bool>(
    gc: &GaussCoeffs,
    a0: &[f32],
    a1: &[f32],
    a2: &[f32],
    a3: &[f32],
    b0: &[f32],
    b1: &[f32],
    b2: &[f32],
    b3: &[f32],
    op0: *mut f32,
    op1: *mut f32,
    op2: *mut f32,
    op3: *mut f32,
    w: usize,
) {
    let zero = f64x2_splat(0.0);
    let zero_f = f32x4_splat(0.0);
    let (mut p0a, mut q0a) = (zero, zero);
    let (mut p0b, mut q0b) = (zero, zero);
    let (mut p1a, mut q1a) = (zero, zero);
    let (mut p1b, mut q1b) = (zero, zero);
    let (mut p2a_f, mut q2a_f) = (zero_f, zero_f);
    let (mut p2b_f, mut q2b_f) = (zero_f, zero_f);

    let n2_0 = f64x2_splat(gc.n2[0]);
    let n2_1 = f64x2_splat(gc.n2[1]);
    let n2_2 = f64x2_splat(gc.n2[2]);
    let n2_2_f = f32x4_splat(gc.n2[2] as f32);
    let nd1_0 = f64x2_splat(gc.neg_d1[0]);
    let nd1_1 = f64x2_splat(gc.neg_d1[1]);
    let neg_one = f64x2_splat(-1.0);

    let ap0 = a0.as_ptr();
    let ap1 = a1.as_ptr();
    let ap2 = a2.as_ptr();
    let ap3 = a3.as_ptr();
    let bp0 = b0.as_ptr();
    let bp1 = b1.as_ptr();
    let bp2 = b2.as_ptr();
    let bp3 = b3.as_ptr();

    let w_i = w as isize;
    let first_aligned = 8isize.min(w_i);

    macro_rules! scalar_col {
        ($n:expr) => {{
            let loff = (6 + $n) as usize;
            let roff = (16 + $n) as usize;
            let s0 = if HAS_B { *ap0.add(loff) * *bp0.add(loff) + *ap0.add(roff) * *bp0.add(roff) } else { *ap0.add(loff) + *ap0.add(roff) };
            let s1 = if HAS_B { *ap1.add(loff) * *bp1.add(loff) + *ap1.add(roff) * *bp1.add(roff) } else { *ap1.add(loff) + *ap1.add(roff) };
            let s2 = if HAS_B { *ap2.add(loff) * *bp2.add(loff) + *ap2.add(roff) * *bp2.add(roff) } else { *ap2.add(loff) + *ap2.add(roff) };
            let s3 = if HAS_B { *ap3.add(loff) * *bp3.add(loff) + *ap3.add(roff) * *bp3.add(roff) } else { *ap3.add(loff) + *ap3.add(roff) };
            let sa = f64x2(s0 as f64, s1 as f64);
            let sb = f64x2(s2 as f64, s3 as f64);

            let v0a = fma_d2(neg_one, q0a, mul_f32_d2(sa, n2_0));
            let v0b = fma_d2(neg_one, q0b, mul_f32_d2(sb, n2_0));
            q0a = p0a; q0b = p0b;
            let y0af = fma_d2_to_f32(nd1_0, p0a, v0a);
            let y0bf = fma_d2_to_f32(nd1_0, p0b, v0b);
            p0a = f64x2_promote_low_f32x4(y0af);
            p0b = f64x2_promote_low_f32x4(y0bf);

            let v1a = fma_d2(neg_one, q1a, mul_f32_d2(sa, n2_1));
            let v1b = fma_d2(neg_one, q1b, mul_f32_d2(sb, n2_1));
            q1a = p1a; q1b = p1b;
            let y1af = fma_d2_to_f32(nd1_1, p1a, v1a);
            let y1bf = fma_d2_to_f32(nd1_1, p1b, v1b);
            p1a = f64x2_promote_low_f32x4(y1af);
            p1b = f64x2_promote_low_f32x4(y1bf);

            let y2af = f32x4_sub(f32x4_mul(f32x4(s0, s1, 0.0, 0.0), n2_2_f), q2a_f);
            let y2bf = f32x4_sub(f32x4_mul(f32x4(s2, s3, 0.0, 0.0), n2_2_f), q2b_f);
            q2a_f = p2a_f; p2a_f = y2af;
            q2b_f = p2b_f; p2b_f = y2bf;

            if $n >= 0 {
                let oa = f32x4_add(y0af, f32x4_add(y1af, y2af));
                let ob = f32x4_add(y0bf, f32x4_add(y1bf, y2bf));
                let x = $n as usize;
                *op0.add(x) = f32x4_extract_lane::<0>(oa);
                *op1.add(x) = f32x4_extract_lane::<1>(oa);
                *op2.add(x) = f32x4_extract_lane::<0>(ob);
                if WRITE_FOURTH {
                    *op3.add(x) = f32x4_extract_lane::<1>(ob);
                }
            }
        }};
    }

    let mut n: isize = -4;
    while n < first_aligned {
        scalar_col!(n);
        n += 1;
    }

    let fast_end = w_i - 7;
    if n < fast_end {
        let mut q0a_f = demote_pair(q0a);
        let mut q0b_f = demote_pair(q0b);
        let mut q1a_f = demote_pair(q1a);
        let mut q1b_f = demote_pair(q1b);

        let mi0_01_f = f32x4(gc.mul_in[0][0] as f32, gc.mul_in[0][0] as f32, gc.mul_in[0][1] as f32, gc.mul_in[0][1] as f32);
        let mi0_23_f = f32x4(gc.mul_in[0][2] as f32, gc.mul_in[0][2] as f32, gc.mul_in[0][3] as f32, gc.mul_in[0][3] as f32);
        let mi0_0 = n2_0;
        let mi0_1 = f64x2_splat(gc.mul_in[0][1]);
        let mi0_2 = f64x2_splat(gc.mul_in[0][2]);
        let mp0 = [
            f64x2_splat(gc.mul_prev[0][0]), f64x2_splat(gc.mul_prev[0][1]),
            f64x2_splat(gc.mul_prev[0][2]), f64x2_splat(gc.mul_prev[0][3]),
        ];
        let mp20_1 = f64x2_splat(gc.mul_prev2[0][1]);
        let mp20_2 = f64x2_splat(gc.mul_prev2[0][2]);
        let mp20_3 = f64x2_splat(gc.mul_prev2[0][3]);

        let mi1_01_f = f32x4(gc.mul_in[1][0] as f32, gc.mul_in[1][0] as f32, gc.mul_in[1][1] as f32, gc.mul_in[1][1] as f32);
        let mi1_23_f = f32x4(gc.mul_in[1][2] as f32, gc.mul_in[1][2] as f32, gc.mul_in[1][3] as f32, gc.mul_in[1][3] as f32);
        let mi1_0 = n2_1;
        let mi1_1 = f64x2_splat(gc.mul_in[1][1]);
        let mi1_2 = f64x2_splat(gc.mul_in[1][2]);
        let mp1 = [
            f64x2_splat(gc.mul_prev[1][0]), f64x2_splat(gc.mul_prev[1][1]),
            f64x2_splat(gc.mul_prev[1][2]), f64x2_splat(gc.mul_prev[1][3]),
        ];
        let mp21_1 = f64x2_splat(gc.mul_prev2[1][1]);
        let mp21_2 = f64x2_splat(gc.mul_prev2[1][2]);
        let mp21_3 = f64x2_splat(gc.mul_prev2[1][3]);

        let mut p01a_buf = [zero_f; 16];
        let mut p23a_buf = [zero_f; 16];
        let mut p01b_buf = [zero_f; 16];
        let mut p23b_buf = [zero_f; 16];

        while n < fast_end {
            let tile_quads = (((fast_end - n + 3) / 4) as usize).min(16);
            let tile_start = n;

            // Subpass 1: sums + interleaved Osc 1 & Osc 2 for Pair A (rows 0,1) and Pair B (rows 2,3).
            for q in 0..tile_quads {
                let col = tile_start + (q as isize) * 4;
                let loff = (6 + col) as usize;
                let roff = (16 + col) as usize;
                let (s0, s1, s2, s3) = if HAS_B {
                    (
                        f32x4_add(
                            f32x4_mul(v128_load(ap0.add(loff) as *const v128), v128_load(bp0.add(loff) as *const v128)),
                            f32x4_mul(v128_load(ap0.add(roff) as *const v128), v128_load(bp0.add(roff) as *const v128)),
                        ),
                        f32x4_add(
                            f32x4_mul(v128_load(ap1.add(loff) as *const v128), v128_load(bp1.add(loff) as *const v128)),
                            f32x4_mul(v128_load(ap1.add(roff) as *const v128), v128_load(bp1.add(roff) as *const v128)),
                        ),
                        f32x4_add(
                            f32x4_mul(v128_load(ap2.add(loff) as *const v128), v128_load(bp2.add(loff) as *const v128)),
                            f32x4_mul(v128_load(ap2.add(roff) as *const v128), v128_load(bp2.add(roff) as *const v128)),
                        ),
                        f32x4_add(
                            f32x4_mul(v128_load(ap3.add(loff) as *const v128), v128_load(bp3.add(loff) as *const v128)),
                            f32x4_mul(v128_load(ap3.add(roff) as *const v128), v128_load(bp3.add(roff) as *const v128)),
                        ),
                    )
                } else {
                    (
                        f32x4_add(v128_load(ap0.add(loff) as *const v128), v128_load(ap0.add(roff) as *const v128)),
                        f32x4_add(v128_load(ap1.add(loff) as *const v128), v128_load(ap1.add(roff) as *const v128)),
                        f32x4_add(v128_load(ap2.add(loff) as *const v128), v128_load(ap2.add(roff) as *const v128)),
                        f32x4_add(v128_load(ap3.add(loff) as *const v128), v128_load(ap3.add(roff) as *const v128)),
                    )
                };
                let pair01a = i32x4_shuffle::<0, 4, 1, 5>(s0, s1);
                let pair23a = i32x4_shuffle::<2, 6, 3, 7>(s0, s1);
                let pair01b = i32x4_shuffle::<0, 4, 1, 5>(s2, s3);
                let pair23b = i32x4_shuffle::<2, 6, 3, 7>(s2, s3);
                *p01a_buf.get_unchecked_mut(q) = pair01a;
                *p23a_buf.get_unchecked_mut(q) = pair23a;
                *p01b_buf.get_unchecked_mut(q) = pair01b;
                *p23b_buf.get_unchecked_mut(q) = pair23b;

                // Pair A Osc 1 input terms
                let c0a_dup = i32x4_shuffle::<0, 1, 0, 1>(pair01a, pair01a);
                let c1a = f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(pair01a, pair01a));
                let c2a = f64x2_promote_low_f32x4(pair23a);
                let c3a = f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(pair23a, pair23a));
                let m1a_01 = f32x4_mul(c0a_dup, mi1_01_f);
                let m1a_23 = f32x4_mul(c0a_dup, mi1_23_f);

                // Pair B Osc 1 input terms
                let c0b_dup = i32x4_shuffle::<0, 1, 0, 1>(pair01b, pair01b);
                let c1b = f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(pair01b, pair01b));
                let c2b = f64x2_promote_low_f32x4(pair23b);
                let c3b = f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(pair23b, pair23b));
                let m1b_01 = f32x4_mul(c0b_dup, mi1_01_f);
                let m1b_23 = f32x4_mul(c0b_dup, mi1_23_f);

                let o10a = fma_d2_to_f32(mp1[0], p1a, f64x2_promote_low_f32x4(f32x4_sub(m1a_01, q1a_f)));
                let o10b = fma_d2_to_f32(mp1[0], p1b, f64x2_promote_low_f32x4(f32x4_sub(m1b_01, q1b_f)));
                let o11a = fma_d2_to_f32(mp1[1], p1a, fma_d2(mp21_1, q1a, fma_d2(mi1_0, c1a, f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(m1a_01, m1a_01)))));
                let o11b = fma_d2_to_f32(mp1[1], p1b, fma_d2(mp21_1, q1b, fma_d2(mi1_0, c1b, f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(m1b_01, m1b_01)))));
                let o12a = fma_d2_to_f32(mp1[2], p1a, fma_d2(mp21_2, q1a, fma_d2(mi1_0, c2a, fma_d2(mi1_1, c1a, f64x2_promote_low_f32x4(m1a_23)))));
                let o12b = fma_d2_to_f32(mp1[2], p1b, fma_d2(mp21_2, q1b, fma_d2(mi1_0, c2b, fma_d2(mi1_1, c1b, f64x2_promote_low_f32x4(m1b_23)))));
                let o13a = fma_d2_to_f32(mp1[3], p1a, fma_d2(mp21_3, q1a, fma_d2(mi1_0, c3a, fma_d2(mi1_1, c2a, fma_d2(mi1_2, c1a, f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(m1a_23, m1a_23)))))));
                let o13b = fma_d2_to_f32(mp1[3], p1b, fma_d2(mp21_3, q1b, fma_d2(mi1_0, c3b, fma_d2(mi1_1, c2b, fma_d2(mi1_2, c1b, f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(m1b_23, m1b_23)))))));
                q1a_f = o12a; q1a = f64x2_promote_low_f32x4(o12a); p1a = f64x2_promote_low_f32x4(o13a);
                q1b_f = o12b; q1b = f64x2_promote_low_f32x4(o12b); p1b = f64x2_promote_low_f32x4(o13b);

                // Osc 2 Pair A
                let c01a_n2 = f32x4_mul(pair01a, n2_2_f);
                let c1a_n2 = i32x4_shuffle::<2, 3, 2, 3>(c01a_n2, c01a_n2);
                let o20a = f32x4_sub(c01a_n2, q2a_f);
                let o21a = f32x4_sub(c1a_n2, p2a_f);
                let neg_c01a_n2 = f32x4_neg(c01a_n2);
                let o22a = f32x4_add(fma_d2_to_f32(n2_2, c2a, f64x2_promote_low_f32x4(neg_c01a_n2)), q2a_f);
                let o23a = f32x4_add(fma_d2_to_f32(n2_2, c3a, f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(neg_c01a_n2, neg_c01a_n2))), p2a_f);
                q2a_f = o22a; p2a_f = o23a;

                // Osc 2 Pair B
                let c01b_n2 = f32x4_mul(pair01b, n2_2_f);
                let c1b_n2 = i32x4_shuffle::<2, 3, 2, 3>(c01b_n2, c01b_n2);
                let o20b = f32x4_sub(c01b_n2, q2b_f);
                let o21b = f32x4_sub(c1b_n2, p2b_f);
                let neg_c01b_n2 = f32x4_neg(c01b_n2);
                let o22b = f32x4_add(fma_d2_to_f32(n2_2, c2b, f64x2_promote_low_f32x4(neg_c01b_n2)), q2b_f);
                let o23b = f32x4_add(fma_d2_to_f32(n2_2, c3b, f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(neg_c01b_n2, neg_c01b_n2))), p2b_f);
                q2b_f = o22b; p2b_f = o23b;

                let x = col as usize;
                let p01a = i32x4_shuffle::<0, 1, 4, 5>(f32x4_add(o10a, o20a), f32x4_add(o11a, o21a));
                let p23a = i32x4_shuffle::<0, 1, 4, 5>(f32x4_add(o12a, o22a), f32x4_add(o13a, o23a));
                v128_store(op0.add(x) as *mut v128, i32x4_shuffle::<0, 2, 4, 6>(p01a, p23a));
                v128_store(op1.add(x) as *mut v128, i32x4_shuffle::<1, 3, 5, 7>(p01a, p23a));

                let p01b = i32x4_shuffle::<0, 1, 4, 5>(f32x4_add(o10b, o20b), f32x4_add(o11b, o21b));
                let p23b = i32x4_shuffle::<0, 1, 4, 5>(f32x4_add(o12b, o22b), f32x4_add(o13b, o23b));
                v128_store(op2.add(x) as *mut v128, i32x4_shuffle::<0, 2, 4, 6>(p01b, p23b));
                if WRITE_FOURTH {
                    v128_store(op3.add(x) as *mut v128, i32x4_shuffle::<1, 3, 5, 7>(p01b, p23b));
                }
            }

            // Subpass 2: interleaved Osc 0 for Pair A and Pair B -> add into op0..op3.
            for q in 0..tile_quads {
                let col = tile_start + (q as isize) * 4;
                let pair01a = *p01a_buf.get_unchecked(q);
                let pair23a = *p23a_buf.get_unchecked(q);
                let pair01b = *p01b_buf.get_unchecked(q);
                let pair23b = *p23b_buf.get_unchecked(q);

                let c0a_dup = i32x4_shuffle::<0, 1, 0, 1>(pair01a, pair01a);
                let c1a = f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(pair01a, pair01a));
                let c2a = f64x2_promote_low_f32x4(pair23a);
                let c3a = f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(pair23a, pair23a));
                let m0a_01 = f32x4_mul(c0a_dup, mi0_01_f);
                let m0a_23 = f32x4_mul(c0a_dup, mi0_23_f);

                let c0b_dup = i32x4_shuffle::<0, 1, 0, 1>(pair01b, pair01b);
                let c1b = f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(pair01b, pair01b));
                let c2b = f64x2_promote_low_f32x4(pair23b);
                let c3b = f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(pair23b, pair23b));
                let m0b_01 = f32x4_mul(c0b_dup, mi0_01_f);
                let m0b_23 = f32x4_mul(c0b_dup, mi0_23_f);

                let o00a = fma_d2_to_f32(mp0[0], p0a, f64x2_promote_low_f32x4(f32x4_sub(m0a_01, q0a_f)));
                let o00b = fma_d2_to_f32(mp0[0], p0b, f64x2_promote_low_f32x4(f32x4_sub(m0b_01, q0b_f)));
                let o01a = fma_d2_to_f32(mp0[1], p0a, fma_d2(mp20_1, q0a, fma_d2(mi0_0, c1a, f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(m0a_01, m0a_01)))));
                let o01b = fma_d2_to_f32(mp0[1], p0b, fma_d2(mp20_1, q0b, fma_d2(mi0_0, c1b, f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(m0b_01, m0b_01)))));
                let o02a = fma_d2_to_f32(mp0[2], p0a, fma_d2(mp20_2, q0a, fma_d2(mi0_0, c2a, fma_d2(mi0_1, c1a, f64x2_promote_low_f32x4(m0a_23)))));
                let o02b = fma_d2_to_f32(mp0[2], p0b, fma_d2(mp20_2, q0b, fma_d2(mi0_0, c2b, fma_d2(mi0_1, c1b, f64x2_promote_low_f32x4(m0b_23)))));
                let o03a = fma_d2_to_f32(mp0[3], p0a, fma_d2(mp20_3, q0a, fma_d2(mi0_0, c3a, fma_d2(mi0_1, c2a, fma_d2(mi0_2, c1a, f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(m0a_23, m0a_23)))))));
                let o03b = fma_d2_to_f32(mp0[3], p0b, fma_d2(mp20_3, q0b, fma_d2(mi0_0, c3b, fma_d2(mi0_1, c2b, fma_d2(mi0_2, c1b, f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(m0b_23, m0b_23)))))));
                q0a_f = o02a; q0a = f64x2_promote_low_f32x4(o02a); p0a = f64x2_promote_low_f32x4(o03a);
                q0b_f = o02b; q0b = f64x2_promote_low_f32x4(o02b); p0b = f64x2_promote_low_f32x4(o03b);

                let x = col as usize;
                let p01a = i32x4_shuffle::<0, 1, 4, 5>(o00a, o01a);
                let p23a = i32x4_shuffle::<0, 1, 4, 5>(o02a, o03a);
                v128_store(op0.add(x) as *mut v128, f32x4_add(i32x4_shuffle::<0, 2, 4, 6>(p01a, p23a), v128_load(op0.add(x) as *const v128)));
                v128_store(op1.add(x) as *mut v128, f32x4_add(i32x4_shuffle::<1, 3, 5, 7>(p01a, p23a), v128_load(op1.add(x) as *const v128)));

                let p01b = i32x4_shuffle::<0, 1, 4, 5>(o00b, o01b);
                let p23b = i32x4_shuffle::<0, 1, 4, 5>(o02b, o03b);
                v128_store(op2.add(x) as *mut v128, f32x4_add(i32x4_shuffle::<0, 2, 4, 6>(p01b, p23b), v128_load(op2.add(x) as *const v128)));
                if WRITE_FOURTH {
                    v128_store(op3.add(x) as *mut v128, f32x4_add(i32x4_shuffle::<1, 3, 5, 7>(p01b, p23b), v128_load(op3.add(x) as *const v128)));
                }
            }
            n = tile_start + (tile_quads as isize) * 4;
        }
    }

    while n < w_i {
        scalar_col!(n);
        n += 1;
    }
}

fn horiz_blur_4rows<const HAS_B: bool>(
    gc: &GaussCoeffs,
    a: [&[f32]; 4],
    b: [&[f32]; 4],
    same: [bool; 4],
    out_ring: &mut [f32],
    w: usize,
    aligned_w: usize,
    y0: usize,
    count: usize,
) {
    let mut uniq = [0usize; 4];
    let mut nu = 0usize;
    for k in 0..count {
        if !same[k] {
            uniq[nu] = k;
            nu += 1;
        }
    }

    #[cfg(target_arch = "wasm32")]
    unsafe {
        let base = out_ring.as_mut_ptr();
        if nu == 4 {
            let (k0, k1, k2, k3) = (uniq[0], uniq[1], uniq[2], uniq[3]);
            let op0 = base.add(((y0 + k0) & 15) * aligned_w);
            let op1 = base.add(((y0 + k1) & 15) * aligned_w);
            let op2 = base.add(((y0 + k2) & 15) * aligned_w);
            let op3 = base.add(((y0 + k3) & 15) * aligned_w);
            horiz_blur_4rows_exact::<HAS_B, true>(gc, a[k0], a[k1], a[k2], a[k3], b[k0], b[k1], b[k2], b[k3], op0, op1, op2, op3, w);
        } else if nu == 3 {
            let (k0, k1, k2) = (uniq[0], uniq[1], uniq[2]);
            let op0 = base.add(((y0 + k0) & 15) * aligned_w);
            let op1 = base.add(((y0 + k1) & 15) * aligned_w);
            let op2 = base.add(((y0 + k2) & 15) * aligned_w);
            horiz_blur_4rows_exact::<HAS_B, false>(gc, a[k0], a[k1], a[k2], a[k2], b[k0], b[k1], b[k2], b[k2], op0, op1, op2, op2, w);
        } else if nu >= 1 {
            let k0 = uniq[0];
            let k1 = if nu >= 2 { uniq[1] } else { k0 };
            let op0 = base.add(((y0 + k0) & 15) * aligned_w);
            let op1 = base.add(((y0 + k1) & 15) * aligned_w);
            horiz_blur_2rows::<HAS_B>(gc, a[k0], a[k1], b[k0], b[k1], op0, op1, nu >= 2, w);
        }
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        let _ = w;
        for &r in &uniq[..nu] {
            let mut prev = [0.0f32; 3];
            let mut prev2 = [0.0f32; 3];
            let dst = &mut out_ring[((y0 + r) & 15) * aligned_w..(((y0 + r) & 15) + 1) * aligned_w];
            for n in -4..(aligned_w as isize) {
                let loff = (6 + n) as usize;
                let roff = (16 + n) as usize;
                let lv = if HAS_B { a[r][loff] * b[r][loff] } else { a[r][loff] };
                let rv = if HAS_B { a[r][roff] * b[r][roff] } else { a[r][roff] };
                let sum = lv + rv;
                let mut o = [0.0f32; 3];
                for i in 0..3 {
                    let y = fma_f32(gc.n2[i] as f32, sum, fma_f32(gc.neg_d1[i] as f32, prev[i], -prev2[i]));
                    prev2[i] = prev[i];
                    prev[i] = y;
                    o[i] = y;
                }
                if n >= 0 {
                    dst[n as usize] = o[0] + (o[1] + o[2]);
                }
            }
        }
    }

    // Copy any duplicate rows from the immediately preceding row (bit-for-bit identical).
    for k in 0..count {
        if same[k] {
            let src_off = ((y0 + k - 1) & 15) * aligned_w;
            let dst_off = ((y0 + k) & 15) * aligned_w;
            out_ring.copy_within(src_off..src_off + aligned_w, dst_off);
        }
    }
}

/// Streaming vertical FastGaussian state for one channel/blur stream.
struct VertBlur {
    /// 16-row horizontal-blur output ring (`16 * aligned_w`).
    ring: Vec<f32>,
    /// Per-2-column interleaved f64 oscillator history (exact f32 values kept promoted!):
    /// `[p0(2), q0(2), p1(2), q1(2), p2(2), q2(2)]` = `6 * aligned_w` f64s.
    state: Vec<f64>,
    aligned_w: usize,
    height: usize,
}

impl VertBlur {
    fn new(aligned_w: usize, height: usize) -> Self {
        Self {
            ring: vec![0.0; 16 * aligned_w],
            state: vec![0.0; 6 * aligned_w],
            aligned_w,
            height,
        }
    }

    fn reset(&mut self) {
        self.state.fill(0.0);
    }

    /// Advance vertical recurrence to row `n` (`-4..height`), matching `fast-ssim2` bit-for-bit.
    /// Writes `out[0..aligned_w]` when `n >= 0`.
    fn step(&mut self, gc: &GaussCoeffs, n: isize, out: &mut [f32]) {
        let top = n - 6;
        let bottom = n + 4;
        let h = self.height as isize;
        let aw = self.aligned_w;
        let has_top = top >= 0;
        let has_bot = bottom < h;
        let top_off = if has_top { (top as usize & 15) * aw } else { 0 };
        let bot_off = if has_bot { (bottom as usize & 15) * aw } else { 0 };
        let emit = n >= 0;

        #[cfg(target_arch = "wasm32")]
        unsafe {
            let n2_0 = f64x2_splat(gc.n2[0]);
            let n2_1 = f64x2_splat(gc.n2[1]);
            let n2_2 = f64x2_splat(gc.n2[2]);
            let nd1_0 = f64x2_splat(gc.neg_d1[0]);
            let nd1_1 = f64x2_splat(gc.neg_d1[1]);
            let zero_f = f32x4_splat(0.0);

            let top_ptr = self.ring.as_ptr().add(top_off);
            let bot_ptr = self.ring.as_ptr().add(bot_off);
            let st_ptr = self.state.as_mut_ptr();
            let out_ptr = out.as_mut_ptr();

            let mut x = 0usize;
            while x < aw {
                let sum = match (has_top, has_bot) {
                    (true, true) => f32x4_add(
                        v128_load(top_ptr.add(x) as *const v128),
                        v128_load(bot_ptr.add(x) as *const v128),
                    ),
                    (false, true) => v128_load(bot_ptr.add(x) as *const v128),
                    (true, false) => v128_load(top_ptr.add(x) as *const v128),
                    (false, false) => zero_f,
                };
                let sum_lo = f64x2_promote_low_f32x4(sum);
                let sum_hi = f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(sum, sum));

                // Pair 0 (columns x, x+1)
                let s0 = st_ptr.add(x * 6);
                let p0 = v128_load(s0 as *const v128);
                let q0 = v128_load(s0.add(2) as *const v128);
                let y0_lo_f = fma_d2_to_f32(n2_0, sum_lo, fms_d2(nd1_0, p0, q0));
                v128_store(s0 as *mut v128, f64x2_promote_low_f32x4(y0_lo_f));
                v128_store(s0.add(2) as *mut v128, p0);

                let p1 = v128_load(s0.add(4) as *const v128);
                let q1 = v128_load(s0.add(6) as *const v128);
                let y1_lo_f = fma_d2_to_f32(n2_1, sum_lo, fms_d2(nd1_1, p1, q1));
                v128_store(s0.add(4) as *mut v128, f64x2_promote_low_f32x4(y1_lo_f));
                v128_store(s0.add(6) as *mut v128, p1);

                let p2 = v128_load(s0.add(8) as *const v128);
                let q2 = v128_load(s0.add(10) as *const v128);
                let y2_lo_f = demote_pair(f64x2_sub(f64x2_mul(n2_2, sum_lo), q2));
                v128_store(s0.add(8) as *mut v128, f64x2_promote_low_f32x4(y2_lo_f));
                v128_store(s0.add(10) as *mut v128, p2);

                // Pair 1 (columns x+2, x+3)
                let s1 = s0.add(12);
                let p0 = v128_load(s1 as *const v128);
                let q0 = v128_load(s1.add(2) as *const v128);
                let y0_hi_f = fma_d2_to_f32(n2_0, sum_hi, fms_d2(nd1_0, p0, q0));
                v128_store(s1 as *mut v128, f64x2_promote_low_f32x4(y0_hi_f));
                v128_store(s1.add(2) as *mut v128, p0);

                let p1 = v128_load(s1.add(4) as *const v128);
                let q1 = v128_load(s1.add(6) as *const v128);
                let y1_hi_f = fma_d2_to_f32(n2_1, sum_hi, fms_d2(nd1_1, p1, q1));
                v128_store(s1.add(4) as *mut v128, f64x2_promote_low_f32x4(y1_hi_f));
                v128_store(s1.add(6) as *mut v128, p1);

                let p2 = v128_load(s1.add(8) as *const v128);
                let q2 = v128_load(s1.add(10) as *const v128);
                let y2_hi_f = demote_pair(f64x2_sub(f64x2_mul(n2_2, sum_hi), q2));
                v128_store(s1.add(8) as *mut v128, f64x2_promote_low_f32x4(y2_hi_f));
                v128_store(s1.add(10) as *mut v128, p2);

                if emit {
                    let o_lo = f32x4_add(y0_lo_f, f32x4_add(y1_lo_f, y2_lo_f));
                    let o_hi = f32x4_add(y0_hi_f, f32x4_add(y1_hi_f, y2_hi_f));
                    v128_store(out_ptr.add(x) as *mut v128, i32x4_shuffle::<0, 1, 4, 5>(o_lo, o_hi));
                }
                x += 4;
            }
        }
        #[cfg(not(target_arch = "wasm32"))]
        {
            for x in 0..aw {
                let sum = match (has_top, has_bot) {
                    (true, true) => self.ring[top_off + x] + self.ring[bot_off + x],
                    (false, true) => self.ring[bot_off + x],
                    (true, false) => self.ring[top_off + x],
                    (false, false) => 0.0,
                };
                let pair = x / 2;
                let lane = x % 2;
                let base = pair * 12 + lane;
                let mut o = [0.0f32; 3];
                for i in 0..3 {
                    let p = self.state[base + i * 4] as f32;
                    let q = self.state[base + i * 4 + 2] as f32;
                    let y = fma_f32(gc.n2[i] as f32, sum, fma_f32(gc.neg_d1[i] as f32, p, -q));
                    self.state[base + i * 4] = y as f64;
                    self.state[base + i * 4 + 2] = p as f64;
                    o[i] = y;
                }
                if emit {
                    out[x] = o[0] + (o[1] + o[2]);
                }
            }
        }
    }

    /// Advance vertical recurrence across 4 consecutive interior rows `n0..n0+4`
    /// where `n0 >= 6` and `n0 + 7 < height` (so all `top >= 0` and `bottom < height`),
    /// loading and storing oscillator state once per 4 rows (4× less state bandwidth).
    /// Writes `out[k * aligned_w .. (k + 1) * aligned_w]` for `k in 0..4`.
    fn step_4rows_interior(&mut self, gc: &GaussCoeffs, n0: isize, out: &mut [f32]) {
        let aw = self.aligned_w;
        #[cfg(target_arch = "wasm32")]
        unsafe {
            let n2_0 = f64x2_splat(gc.n2[0]);
            let n2_1 = f64x2_splat(gc.n2[1]);
            let n2_2 = f64x2_splat(gc.n2[2]);
            let nd1_0 = f64x2_splat(gc.neg_d1[0]);
            let nd1_1 = f64x2_splat(gc.neg_d1[1]);

            let ring_ptr = self.ring.as_ptr();
            let t0 = ring_ptr.add(((n0 - 6) as usize & 15) * aw);
            let t1 = ring_ptr.add(((n0 - 5) as usize & 15) * aw);
            let t2 = ring_ptr.add(((n0 - 4) as usize & 15) * aw);
            let t3 = ring_ptr.add(((n0 - 3) as usize & 15) * aw);
            let b0 = ring_ptr.add(((n0 + 4) as usize & 15) * aw);
            let b1 = ring_ptr.add(((n0 + 5) as usize & 15) * aw);
            let b2 = ring_ptr.add(((n0 + 6) as usize & 15) * aw);
            let b3 = ring_ptr.add(((n0 + 7) as usize & 15) * aw);

            let st_ptr = self.state.as_mut_ptr();
            let out0 = out.as_mut_ptr();
            let out1 = out0.add(aw);
            let out2 = out0.add(aw * 2);
            let out3 = out0.add(aw * 3);

            let mut x = 0usize;
            while x < aw {
                let sum0 = f32x4_add(v128_load(t0.add(x) as *const v128), v128_load(b0.add(x) as *const v128));
                let sum1 = f32x4_add(v128_load(t1.add(x) as *const v128), v128_load(b1.add(x) as *const v128));
                let sum2 = f32x4_add(v128_load(t2.add(x) as *const v128), v128_load(b2.add(x) as *const v128));
                let sum3 = f32x4_add(v128_load(t3.add(x) as *const v128), v128_load(b3.add(x) as *const v128));

                // Interleave Pair 0 (x, x+1) and Pair 1 (x+2, x+3) per row to keep 6 independent
                // FP oscillator chains in flight (saturating wide SIMD pipelines with zero spills).
                let sp0 = st_ptr.add(x * 6);
                let sp1 = sp0.add(12);
                let mut p0a = v128_load(sp0 as *const v128);
                let mut q0a = v128_load(sp0.add(2) as *const v128);
                let mut p1a = v128_load(sp0.add(4) as *const v128);
                let mut q1a = v128_load(sp0.add(6) as *const v128);
                let mut p2a = v128_load(sp0.add(8) as *const v128);
                let mut q2a = v128_load(sp0.add(10) as *const v128);

                let mut p0b = v128_load(sp1 as *const v128);
                let mut q0b = v128_load(sp1.add(2) as *const v128);
                let mut p1b = v128_load(sp1.add(4) as *const v128);
                let mut q1b = v128_load(sp1.add(6) as *const v128);
                let mut p2b = v128_load(sp1.add(8) as *const v128);
                let mut q2b = v128_load(sp1.add(10) as *const v128);

                macro_rules! step_both {
                    ($sum:expr, $out_p:expr) => {{
                        let sa = f64x2_promote_low_f32x4($sum);
                        let sb = f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>($sum, $sum));

                        let y0a = fma_d2_to_f32(n2_0, sa, fms_d2(nd1_0, p0a, q0a));
                        let y0b = fma_d2_to_f32(n2_0, sb, fms_d2(nd1_0, p0b, q0b));
                        q0a = p0a; p0a = f64x2_promote_low_f32x4(y0a);
                        q0b = p0b; p0b = f64x2_promote_low_f32x4(y0b);

                        let y1a = fma_d2_to_f32(n2_1, sa, fms_d2(nd1_1, p1a, q1a));
                        let y1b = fma_d2_to_f32(n2_1, sb, fms_d2(nd1_1, p1b, q1b));
                        q1a = p1a; p1a = f64x2_promote_low_f32x4(y1a);
                        q1b = p1b; p1b = f64x2_promote_low_f32x4(y1b);

                        let y2a = demote_pair(f64x2_sub(f64x2_mul(n2_2, sa), q2a));
                        let y2b = demote_pair(f64x2_sub(f64x2_mul(n2_2, sb), q2b));
                        q2a = p2a; p2a = f64x2_promote_low_f32x4(y2a);
                        q2b = p2b; p2b = f64x2_promote_low_f32x4(y2b);

                        let oa = f32x4_add(y0a, f32x4_add(y1a, y2a));
                        let ob = f32x4_add(y0b, f32x4_add(y1b, y2b));
                        v128_store($out_p.add(x) as *mut v128, i32x4_shuffle::<0, 1, 4, 5>(oa, ob));
                    }};
                }

                step_both!(sum0, out0);
                step_both!(sum1, out1);
                step_both!(sum2, out2);
                step_both!(sum3, out3);

                v128_store(sp0 as *mut v128, p0a);
                v128_store(sp0.add(2) as *mut v128, q0a);
                v128_store(sp0.add(4) as *mut v128, p1a);
                v128_store(sp0.add(6) as *mut v128, q1a);
                v128_store(sp0.add(8) as *mut v128, p2a);
                v128_store(sp0.add(10) as *mut v128, q2a);

                v128_store(sp1 as *mut v128, p0b);
                v128_store(sp1.add(2) as *mut v128, q0b);
                v128_store(sp1.add(4) as *mut v128, p1b);
                v128_store(sp1.add(6) as *mut v128, q1b);
                v128_store(sp1.add(8) as *mut v128, p2b);
                v128_store(sp1.add(10) as *mut v128, q2b);
                x += 4;
            }
        }
        #[cfg(not(target_arch = "wasm32"))]
        {
            for k in 0..4 {
                self.step(gc, n0 + k as isize, &mut out[k * aw..(k + 1) * aw]);
            }
        }
    }
}

#[derive(Clone, Copy)]
struct ChannelMask {
    ssim_l1: bool,
    ssim_l4: bool,
    art_l1: bool,
    art_l4: bool,
    det_l1: bool,
    det_l4: bool,
}

impl ChannelMask {
    fn for_channel_scale(c: usize, s: usize, num_scales: usize) -> Self {
        let base = (c * num_scales + s) * 6;
        Self {
            ssim_l1: WEIGHT[base] != 0.0,
            art_l1: WEIGHT[base + 1] != 0.0,
            det_l1: WEIGHT[base + 2] != 0.0,
            ssim_l4: WEIGHT[base + 3] != 0.0,
            art_l4: WEIGHT[base + 4] != 0.0,
            det_l4: WEIGHT[base + 5] != 0.0,
        }
    }
    #[inline(always)]
    fn bits(self) -> u8 {
        (self.ssim_l1 as u8)
            | ((self.ssim_l4 as u8) << 1)
            | ((self.art_l1 as u8) << 2)
            | ((self.art_l4 as u8) << 3)
            | ((self.det_l1 as u8) << 4)
            | ((self.det_l4 as u8) << 5)
    }
    #[inline(always)]
    fn need_ssim(self) -> bool {
        self.ssim_l1 || self.ssim_l4
    }
    #[inline(always)]
    fn need_edge(self) -> bool {
        self.art_l1 || self.art_l4 || self.det_l1 || self.det_l4
    }
    #[inline(always)]
    fn active(self) -> bool {
        self.need_ssim() || self.need_edge()
    }
}

#[inline(always)]
fn to4(x: f64) -> f64 {
    let x2 = x * x;
    x2 * x2
}

/// Fused SSIM + EdgeDiff row accumulation for one channel, const-specialized by active mask.
#[allow(clippy::too_many_arguments)]
fn accumulate_maps_row(
    mask: ChannelMask,
    img1: &[f32],
    img2: &[f32],
    m1: &[f32],
    m2: &[f32],
    s11: &[f32],
    s22: &[f32],
    s12: &[f32],
    w: usize,
    ssim_sum: &mut [f64; 2],
    edge_sum: &mut [f64; 4],
) {
    match mask.bits() {
        4 => accumulate_maps_row_const::<4>(img1, img2, m1, m2, s11, s22, s12, w, ssim_sum, edge_sum),
        12 => accumulate_maps_row_const::<12>(img1, img2, m1, m2, s11, s22, s12, w, ssim_sum, edge_sum),
        34 => accumulate_maps_row_const::<34>(img1, img2, m1, m2, s11, s22, s12, w, ssim_sum, edge_sum),
        43 => accumulate_maps_row_const::<43>(img1, img2, m1, m2, s11, s22, s12, w, ssim_sum, edge_sum),
        46 => accumulate_maps_row_const::<46>(img1, img2, m1, m2, s11, s22, s12, w, ssim_sum, edge_sum),
        47 => accumulate_maps_row_const::<47>(img1, img2, m1, m2, s11, s22, s12, w, ssim_sum, edge_sum),
        _ => accumulate_maps_row_dyn(mask, img1, img2, m1, m2, s11, s22, s12, w, ssim_sum, edge_sum),
    }
}

#[allow(clippy::too_many_arguments)]
fn accumulate_maps_row_const<const M: u8>(
    img1: &[f32],
    img2: &[f32],
    m1: &[f32],
    m2: &[f32],
    s11: &[f32],
    s22: &[f32],
    s12: &[f32],
    w: usize,
    ssim_sum: &mut [f64; 2],
    edge_sum: &mut [f64; 4],
) {
    let mask = ChannelMask {
        ssim_l1: (M & 1) != 0,
        ssim_l4: (M & 2) != 0,
        art_l1: (M & 4) != 0,
        art_l4: (M & 8) != 0,
        det_l1: (M & 16) != 0,
        det_l4: (M & 32) != 0,
    };
    accumulate_maps_row_dyn(mask, img1, img2, m1, m2, s11, s22, s12, w, ssim_sum, edge_sum);
}

#[allow(clippy::too_many_arguments)]
#[inline(always)]
fn accumulate_maps_row_dyn(
    mask: ChannelMask,
    img1: &[f32],
    img2: &[f32],
    m1: &[f32],
    m2: &[f32],
    s11: &[f32],
    s22: &[f32],
    s12: &[f32],
    w: usize,
    ssim_sum: &mut [f64; 2],
    edge_sum: &mut [f64; 4],
) {
    let need_ssim = mask.need_ssim();
    let need_edge = mask.need_edge();
    let mut ss0 = ssim_sum[0];
    let mut ss1 = ssim_sum[1];
    let mut ea0 = edge_sum[0];
    let mut ea1 = edge_sum[1];
    let mut ed0 = edge_sum[2];
    let mut ed1 = edge_sum[3];

    #[cfg(target_arch = "wasm32")]
    let start = unsafe {
        let one_f = f32x4_splat(1.0);
        let two_f = f32x4_splat(2.0);
        let kc2 = f32x4_splat(K_C2);
        let one_d = f64x2_splat(1.0);
        let zero_d = f64x2_splat(0.0);

        let mut v_ss0 = zero_d;
        let mut v_ss1 = zero_d;
        let mut v_ea0 = zero_d;
        let mut v_ea1 = zero_d;
        let mut v_ed0 = zero_d;
        let mut v_ed1 = zero_d;

        let p_i1 = img1.as_ptr();
        let p_i2 = img2.as_ptr();
        let p_m1 = m1.as_ptr();
        let p_m2 = m2.as_ptr();
        let p_s11 = s11.as_ptr();
        let p_s22 = s22.as_ptr();
        let p_s12 = s12.as_ptr();

        let w4 = w & !3;
        let mut x = 0usize;
        while x < w4 {
            let mu1 = v128_load(p_m1.add(x) as *const v128);
            let mu2 = v128_load(p_m2.add(x) as *const v128);

            if need_ssim {
                let mu11 = f32x4_mul(mu1, mu1);
                let mu22 = f32x4_mul(mu2, mu2);
                let mu12 = f32x4_mul(mu1, mu2);
                let dm = f32x4_sub(mu1, mu2);
                let num_m = fma_v128(f32x4_neg(dm), dm, one_f);
                let vs11 = v128_load(p_s11.add(x) as *const v128);
                let vs22 = v128_load(p_s22.add(x) as *const v128);
                let vs12 = v128_load(p_s12.add(x) as *const v128);
                let num_s = f32x4_add(f32x4_mul(two_f, f32x4_sub(vs12, mu12)), kc2);
                let denom_s = f32x4_add(f32x4_add(f32x4_sub(vs11, mu11), f32x4_sub(vs22, mu22)), kc2);
                let q = f32x4_div(f32x4_mul(num_m, num_s), denom_s);

                let q_lo = f64x2_promote_low_f32x4(q);
                let q_hi = f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(q, q));
                let d_lo = f64x2_pmax(f64x2_sub(one_d, q_lo), zero_d);
                let d_hi = f64x2_pmax(f64x2_sub(one_d, q_hi), zero_d);
                if mask.ssim_l1 {
                    v_ss0 = f64x2_add(v_ss0, f64x2_add(d_lo, d_hi));
                }
                if mask.ssim_l4 {
                    let d2_lo = f64x2_mul(d_lo, d_lo);
                    let d2_hi = f64x2_mul(d_hi, d_hi);
                    v_ss1 = f64x2_add(v_ss1, f64x2_add(f64x2_mul(d2_lo, d2_lo), f64x2_mul(d2_hi, d2_hi)));
                }
            }

            if need_edge {
                let i1 = v128_load(p_i1.add(x) as *const v128);
                let i2 = v128_load(p_i2.add(x) as *const v128);
                let a2 = f32x4_abs(f32x4_sub(i2, mu2));
                let a1 = f32x4_abs(f32x4_sub(i1, mu1));

                let a2_lo = f64x2_promote_low_f32x4(a2);
                let a2_hi = f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(a2, a2));
                let a1_lo = f64x2_promote_low_f32x4(a1);
                let a1_hi = f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(a1, a1));

                let d1_lo = f64x2_sub(f64x2_div(f64x2_add(one_d, a2_lo), f64x2_add(one_d, a1_lo)), one_d);
                let d1_hi = f64x2_sub(f64x2_div(f64x2_add(one_d, a2_hi), f64x2_add(one_d, a1_hi)), one_d);

                if mask.art_l1 || mask.art_l4 {
                    let art_lo = f64x2_pmax(d1_lo, zero_d);
                    let art_hi = f64x2_pmax(d1_hi, zero_d);
                    if mask.art_l1 {
                        v_ea0 = f64x2_add(v_ea0, f64x2_add(art_lo, art_hi));
                    }
                    if mask.art_l4 {
                        let a2l = f64x2_mul(art_lo, art_lo);
                        let a2h = f64x2_mul(art_hi, art_hi);
                        v_ea1 = f64x2_add(v_ea1, f64x2_add(f64x2_mul(a2l, a2l), f64x2_mul(a2h, a2h)));
                    }
                }
                if mask.det_l1 || mask.det_l4 {
                    let det_lo = f64x2_pmax(f64x2_neg(d1_lo), zero_d);
                    let det_hi = f64x2_pmax(f64x2_neg(d1_hi), zero_d);
                    if mask.det_l1 {
                        v_ed0 = f64x2_add(v_ed0, f64x2_add(det_lo, det_hi));
                    }
                    if mask.det_l4 {
                        let d2l = f64x2_mul(det_lo, det_lo);
                        let d2h = f64x2_mul(det_hi, det_hi);
                        v_ed1 = f64x2_add(v_ed1, f64x2_add(f64x2_mul(d2l, d2l), f64x2_mul(d2h, d2h)));
                    }
                }
            }
            x += 4;
        }
        ss0 += f64x2_extract_lane::<0>(v_ss0) + f64x2_extract_lane::<1>(v_ss0);
        ss1 += f64x2_extract_lane::<0>(v_ss1) + f64x2_extract_lane::<1>(v_ss1);
        ea0 += f64x2_extract_lane::<0>(v_ea0) + f64x2_extract_lane::<1>(v_ea0);
        ea1 += f64x2_extract_lane::<0>(v_ea1) + f64x2_extract_lane::<1>(v_ea1);
        ed0 += f64x2_extract_lane::<0>(v_ed0) + f64x2_extract_lane::<1>(v_ed0);
        ed1 += f64x2_extract_lane::<0>(v_ed1) + f64x2_extract_lane::<1>(v_ed1);
        w4
    };
    #[cfg(not(target_arch = "wasm32"))]
    let start = 0usize;

    for x in start..w {
        let mu1 = m1[x];
        let mu2 = m2[x];
        if need_ssim {
            let mu11 = mu1 * mu1;
            let mu22 = mu2 * mu2;
            let mu12 = mu1 * mu2;
            let dm = mu1 - mu2;
            let num_m = fma_f32(-dm, dm, 1.0);
            let num_s = 2.0 * (s12[x] - mu12) + K_C2;
            let denom_s = (s11[x] - mu11) + (s22[x] - mu22) + K_C2;
            let q = num_m * num_s / denom_s;
            let d = floor_zero(1.0 - q as f64);
            if mask.ssim_l1 {
                ss0 += d;
            }
            if mask.ssim_l4 {
                ss1 += to4(d);
            }
        }
        if need_edge {
            let num = 1.0 + (img2[x] - mu2).abs() as f64;
            let den = 1.0 + (img1[x] - mu1).abs() as f64;
            let d1 = num / den - 1.0;
            if mask.art_l1 || mask.art_l4 {
                let art = floor_zero(d1);
                if mask.art_l1 {
                    ea0 += art;
                }
                if mask.art_l4 {
                    ea1 += to4(art);
                }
            }
            if mask.det_l1 || mask.det_l4 {
                let det = floor_zero(-d1);
                if mask.det_l1 {
                    ed0 += det;
                }
                if mask.det_l4 {
                    ed1 += to4(det);
                }
            }
        }
    }

    ssim_sum[0] = ss0;
    ssim_sum[1] = ss1;
    edge_sum[0] = ea0;
    edge_sum[1] = ea1;
    edge_sum[2] = ed0;
    edge_sum[3] = ed1;
}

/// Sparse cached reference planes for a single `(scale, channel)`.
/// - `EdgeOnly`: Scale 0 X & B need only `|xyb1 - mu1|` (4 B/px instead of 12 B/px).
/// - `Full`: SSIM-active channels store `xyb1`, `mu1`, and `var1 = s11 - mu1^2` (12 B/px).
/// Total across all 6 scales: ~32 B/px opaque, ~64 B/px alpha (vs ~150+ B/px uncached libjxl).
enum ChannelRefCache {
    Inactive,
    EdgeOnly { a1: Vec<f32> },
    Full { xyb1: Vec<f32>, mu1: Vec<f32>, var1: Vec<f32>, eq1: Vec<u8> },
}

impl ChannelRefCache {
    fn new(mask: ChannelMask, n: usize, h: usize) -> Self {
        if mask.need_ssim() {
            Self::Full {
                xyb1: Vec::with_capacity(n),
                mu1: Vec::with_capacity(n),
                var1: Vec::with_capacity(n),
                eq1: vec![0u8; h],
            }
        } else if mask.need_edge() {
            Self::EdgeOnly { a1: Vec::with_capacity(n) }
        } else {
            Self::Inactive
        }
    }

    fn record_row(&mut self, y: usize, w: usize, img1: &[f32], mu1_row: &[f32], s11_row: &[f32]) {
        let off = y * w;
        match self {
            ChannelRefCache::Inactive => {}
            ChannelRefCache::EdgeOnly { a1 } => {
                debug_assert_eq!(a1.len(), off);
                let spare = a1.spare_capacity_mut();
                let dst = &mut spare[..w];
                let mut x = 0usize;
                #[cfg(target_arch = "wasm32")]
                unsafe {
                    let w4 = w & !3;
                    let pi = img1.as_ptr();
                    let pm = mu1_row.as_ptr();
                    let pd = dst.as_mut_ptr() as *mut f32;
                    while x < w4 {
                        let iv = v128_load(pi.add(x) as *const v128);
                        let mv = v128_load(pm.add(x) as *const v128);
                        v128_store(pd.add(x) as *mut v128, f32x4_abs(f32x4_sub(iv, mv)));
                        x += 4;
                    }
                }
                while x < w {
                    dst[x].write((img1[x] - mu1_row[x]).abs());
                    x += 1;
                }
                unsafe { a1.set_len(off + w); }
            }
            ChannelRefCache::Full { xyb1, mu1, var1, .. } => {
                debug_assert_eq!(xyb1.len(), off);
                xyb1.extend_from_slice(&img1[..w]);
                mu1.extend_from_slice(&mu1_row[..w]);
                let spare = var1.spare_capacity_mut();
                let dst = &mut spare[..w];
                let mut x = 0usize;
                #[cfg(target_arch = "wasm32")]
                unsafe {
                    let w4 = w & !3;
                    let ps = s11_row.as_ptr();
                    let pm = mu1_row.as_ptr();
                    let pd = dst.as_mut_ptr() as *mut f32;
                    while x < w4 {
                        let sv = v128_load(ps.add(x) as *const v128);
                        let mv = v128_load(pm.add(x) as *const v128);
                        v128_store(pd.add(x) as *mut v128, f32x4_sub(sv, f32x4_mul(mv, mv)));
                        x += 4;
                    }
                }
                while x < w {
                    let m = mu1_row[x];
                    dst[x].write(s11_row[x] - m * m);
                    x += 1;
                }
                unsafe { var1.set_len(off + w); }
            }
        }
    }
}

struct PassRefCache {
    scales: Vec<[ChannelRefCache; 3]>,
}

impl PassRefCache {
    fn byte_size(ws: &Workspace) -> usize {
        let mut bytes = 0usize;
        for s in &ws.scales {
            let Some(n) = s.w.checked_mul(s.h) else {
                return usize::MAX;
            };
            for c in 0..3 {
                let m = s.blurs[c].mask;
                let per_px = if m.need_ssim() {
                    12usize
                } else if m.need_edge() {
                    4usize
                } else {
                    0usize
                };
                if per_px > 0 {
                    let Some(plane) = n.checked_mul(per_px) else {
                        return usize::MAX;
                    };
                    let Some(sum) = bytes.checked_add(plane) else {
                        return usize::MAX;
                    };
                    bytes = sum;
                }
            }
        }
        bytes
    }

    fn new(ws: &Workspace) -> Self {
        let scales = ws
            .scales
            .iter()
            .map(|s| {
                let n = s.w * s.h;
                let h = s.h;
                [
                    ChannelRefCache::new(s.blurs[0].mask, n, h),
                    ChannelRefCache::new(s.blurs[1].mask, n, h),
                    ChannelRefCache::new(s.blurs[2].mask, n, h),
                ]
            })
            .collect();
        Self { scales }
    }
}

enum RefMode<'a> {
    StreamOnly,
    Build(&'a mut PassRefCache),
    Cached(&'a PassRefCache),
}

impl RefMode<'_> {
    #[inline(always)]
    fn is_cached(&self) -> bool {
        matches!(self, RefMode::Cached(_))
    }
}

/// Fused SSIM + EdgeDiff row accumulation reading precomputed reference data from `ChannelRefCache`,
/// const-specialized for hot Scale 0/1 masks to eliminate inner-loop mask branches.
#[allow(clippy::too_many_arguments)]
fn accumulate_maps_row_cached(
    mask: ChannelMask,
    ref_ch: &ChannelRefCache,
    y: usize,
    img2: &[f32],
    m2: &[f32],
    s22: &[f32],
    s12: &[f32],
    w: usize,
    ssim_sum: &mut [f64; 2],
    edge_sum: &mut [f64; 4],
) {
    match mask.bits() {
        4 => accumulate_maps_row_cached_const::<4>(ref_ch, y, img2, m2, s22, s12, w, ssim_sum, edge_sum),
        12 => accumulate_maps_row_cached_const::<12>(ref_ch, y, img2, m2, s22, s12, w, ssim_sum, edge_sum),
        34 => accumulate_maps_row_cached_const::<34>(ref_ch, y, img2, m2, s22, s12, w, ssim_sum, edge_sum),
        43 => accumulate_maps_row_cached_const::<43>(ref_ch, y, img2, m2, s22, s12, w, ssim_sum, edge_sum),
        46 => accumulate_maps_row_cached_const::<46>(ref_ch, y, img2, m2, s22, s12, w, ssim_sum, edge_sum),
        47 => accumulate_maps_row_cached_const::<47>(ref_ch, y, img2, m2, s22, s12, w, ssim_sum, edge_sum),
        _ => accumulate_maps_row_cached_dyn(mask, ref_ch, y, img2, m2, s22, s12, w, ssim_sum, edge_sum),
    }
}

#[allow(clippy::too_many_arguments)]
fn accumulate_maps_row_cached_const<const M: u8>(
    ref_ch: &ChannelRefCache,
    y: usize,
    img2: &[f32],
    m2: &[f32],
    s22: &[f32],
    s12: &[f32],
    w: usize,
    ssim_sum: &mut [f64; 2],
    edge_sum: &mut [f64; 4],
) {
    let mask = ChannelMask {
        ssim_l1: (M & 1) != 0,
        ssim_l4: (M & 2) != 0,
        art_l1: (M & 4) != 0,
        art_l4: (M & 8) != 0,
        det_l1: (M & 16) != 0,
        det_l4: (M & 32) != 0,
    };
    accumulate_maps_row_cached_dyn(mask, ref_ch, y, img2, m2, s22, s12, w, ssim_sum, edge_sum);
}

#[allow(clippy::too_many_arguments)]
#[inline(always)]
fn accumulate_maps_row_cached_dyn(
    mask: ChannelMask,
    ref_ch: &ChannelRefCache,
    y: usize,
    img2: &[f32],
    m2: &[f32],
    s22: &[f32],
    s12: &[f32],
    w: usize,
    ssim_sum: &mut [f64; 2],
    edge_sum: &mut [f64; 4],
) {
    let off = y * w;
    let need_ssim = mask.need_ssim();
    let need_edge = mask.need_edge();
    let mut ss0 = ssim_sum[0];
    let mut ss1 = ssim_sum[1];
    let mut ea0 = edge_sum[0];
    let mut ea1 = edge_sum[1];
    let mut ed0 = edge_sum[2];
    let mut ed1 = edge_sum[3];

    match ref_ch {
        ChannelRefCache::Inactive => return,
        ChannelRefCache::EdgeOnly { a1 } => {
            let a1_row = &a1[off..off + w];
            #[cfg(target_arch = "wasm32")]
            let start = unsafe {
                let one_d = f64x2_splat(1.0);
                let zero_d = f64x2_splat(0.0);
                let mut v_ea0 = zero_d;
                let mut v_ea1 = zero_d;
                let mut v_ed0 = zero_d;
                let mut v_ed1 = zero_d;
                let p_a1 = a1_row.as_ptr();
                let p_i2 = img2.as_ptr();
                let p_m2 = m2.as_ptr();
                let w4 = w & !3;
                let mut x = 0usize;
                while x < w4 {
                    let a1v = v128_load(p_a1.add(x) as *const v128);
                    let i2 = v128_load(p_i2.add(x) as *const v128);
                    let mu2 = v128_load(p_m2.add(x) as *const v128);
                    let a2 = f32x4_abs(f32x4_sub(i2, mu2));

                    let a2_lo = f64x2_promote_low_f32x4(a2);
                    let a2_hi = f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(a2, a2));
                    let a1_lo = f64x2_promote_low_f32x4(a1v);
                    let a1_hi = f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(a1v, a1v));

                    let d1_lo = f64x2_sub(f64x2_div(f64x2_add(one_d, a2_lo), f64x2_add(one_d, a1_lo)), one_d);
                    let d1_hi = f64x2_sub(f64x2_div(f64x2_add(one_d, a2_hi), f64x2_add(one_d, a1_hi)), one_d);

                    if mask.art_l1 || mask.art_l4 {
                        let art_lo = f64x2_pmax(d1_lo, zero_d);
                        let art_hi = f64x2_pmax(d1_hi, zero_d);
                        if mask.art_l1 {
                            v_ea0 = f64x2_add(v_ea0, f64x2_add(art_lo, art_hi));
                        }
                        if mask.art_l4 {
                            let a2l = f64x2_mul(art_lo, art_lo);
                            let a2h = f64x2_mul(art_hi, art_hi);
                            v_ea1 = f64x2_add(v_ea1, f64x2_add(f64x2_mul(a2l, a2l), f64x2_mul(a2h, a2h)));
                        }
                    }
                    if mask.det_l1 || mask.det_l4 {
                        let det_lo = f64x2_pmax(f64x2_neg(d1_lo), zero_d);
                        let det_hi = f64x2_pmax(f64x2_neg(d1_hi), zero_d);
                        if mask.det_l1 {
                            v_ed0 = f64x2_add(v_ed0, f64x2_add(det_lo, det_hi));
                        }
                        if mask.det_l4 {
                            let d2l = f64x2_mul(det_lo, det_lo);
                            let d2h = f64x2_mul(det_hi, det_hi);
                            v_ed1 = f64x2_add(v_ed1, f64x2_add(f64x2_mul(d2l, d2l), f64x2_mul(d2h, d2h)));
                        }
                    }
                    x += 4;
                }
                ea0 += f64x2_extract_lane::<0>(v_ea0) + f64x2_extract_lane::<1>(v_ea0);
                ea1 += f64x2_extract_lane::<0>(v_ea1) + f64x2_extract_lane::<1>(v_ea1);
                ed0 += f64x2_extract_lane::<0>(v_ed0) + f64x2_extract_lane::<1>(v_ed0);
                ed1 += f64x2_extract_lane::<0>(v_ed1) + f64x2_extract_lane::<1>(v_ed1);
                w4
            };
            #[cfg(not(target_arch = "wasm32"))]
            let start = 0usize;
            for x in start..w {
                let d1 = (1.0 + (img2[x] - m2[x]).abs() as f64) / (1.0 + a1_row[x] as f64) - 1.0;
                if mask.art_l1 || mask.art_l4 {
                    let art = floor_zero(d1);
                    if mask.art_l1 { ea0 += art; }
                    if mask.art_l4 { ea1 += to4(art); }
                }
                if mask.det_l1 || mask.det_l4 {
                    let det = floor_zero(-d1);
                    if mask.det_l1 { ed0 += det; }
                    if mask.det_l4 { ed1 += to4(det); }
                }
            }
        }
        ChannelRefCache::Full { xyb1, mu1, var1, .. } => {
            let img1 = &xyb1[off..off + w];
            let m1 = &mu1[off..off + w];
            let v1 = &var1[off..off + w];
            #[cfg(target_arch = "wasm32")]
            let start = unsafe {
                let one_f = f32x4_splat(1.0);
                let two_f = f32x4_splat(2.0);
                let kc2 = f32x4_splat(K_C2);
                let one_d = f64x2_splat(1.0);
                let zero_d = f64x2_splat(0.0);

                let mut v_ss0 = zero_d;
                let mut v_ss1 = zero_d;
                let mut v_ea0 = zero_d;
                let mut v_ea1 = zero_d;
                let mut v_ed0 = zero_d;
                let mut v_ed1 = zero_d;

                let p_i1 = img1.as_ptr();
                let p_i2 = img2.as_ptr();
                let p_m1 = m1.as_ptr();
                let p_m2 = m2.as_ptr();
                let p_v1 = v1.as_ptr();
                let p_s22 = s22.as_ptr();
                let p_s12 = s12.as_ptr();

                let w4 = w & !3;
                let mut x = 0usize;
                while x < w4 {
                    let mu1 = v128_load(p_m1.add(x) as *const v128);
                    let mu2 = v128_load(p_m2.add(x) as *const v128);

                    if need_ssim {
                        let mu22 = f32x4_mul(mu2, mu2);
                        let mu12 = f32x4_mul(mu1, mu2);
                        let dm = f32x4_sub(mu1, mu2);
                        let num_m = fma_v128(f32x4_neg(dm), dm, one_f);
                        let var1 = v128_load(p_v1.add(x) as *const v128);
                        let vs22 = v128_load(p_s22.add(x) as *const v128);
                        let vs12 = v128_load(p_s12.add(x) as *const v128);
                        let num_s = f32x4_add(f32x4_mul(two_f, f32x4_sub(vs12, mu12)), kc2);
                        let denom_s = f32x4_add(f32x4_add(var1, f32x4_sub(vs22, mu22)), kc2);
                        let q = f32x4_div(f32x4_mul(num_m, num_s), denom_s);

                        let q_lo = f64x2_promote_low_f32x4(q);
                        let q_hi = f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(q, q));
                        let d_lo = f64x2_pmax(f64x2_sub(one_d, q_lo), zero_d);
                        let d_hi = f64x2_pmax(f64x2_sub(one_d, q_hi), zero_d);
                        if mask.ssim_l1 {
                            v_ss0 = f64x2_add(v_ss0, f64x2_add(d_lo, d_hi));
                        }
                        if mask.ssim_l4 {
                            let d2_lo = f64x2_mul(d_lo, d_lo);
                            let d2_hi = f64x2_mul(d_hi, d_hi);
                            v_ss1 = f64x2_add(v_ss1, f64x2_add(f64x2_mul(d2_lo, d2_lo), f64x2_mul(d2_hi, d2_hi)));
                        }
                    }

                    if need_edge {
                        let i1 = v128_load(p_i1.add(x) as *const v128);
                        let i2 = v128_load(p_i2.add(x) as *const v128);
                        let a2 = f32x4_abs(f32x4_sub(i2, mu2));
                        let a1 = f32x4_abs(f32x4_sub(i1, mu1));

                        let a2_lo = f64x2_promote_low_f32x4(a2);
                        let a2_hi = f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(a2, a2));
                        let a1_lo = f64x2_promote_low_f32x4(a1);
                        let a1_hi = f64x2_promote_low_f32x4(i32x4_shuffle::<2, 3, 2, 3>(a1, a1));

                        let d1_lo = f64x2_sub(f64x2_div(f64x2_add(one_d, a2_lo), f64x2_add(one_d, a1_lo)), one_d);
                        let d1_hi = f64x2_sub(f64x2_div(f64x2_add(one_d, a2_hi), f64x2_add(one_d, a1_hi)), one_d);

                        if mask.art_l1 || mask.art_l4 {
                            let art_lo = f64x2_pmax(d1_lo, zero_d);
                            let art_hi = f64x2_pmax(d1_hi, zero_d);
                            if mask.art_l1 {
                                v_ea0 = f64x2_add(v_ea0, f64x2_add(art_lo, art_hi));
                            }
                            if mask.art_l4 {
                                let a2l = f64x2_mul(art_lo, art_lo);
                                let a2h = f64x2_mul(art_hi, art_hi);
                                v_ea1 = f64x2_add(v_ea1, f64x2_add(f64x2_mul(a2l, a2l), f64x2_mul(a2h, a2h)));
                            }
                        }
                        if mask.det_l1 || mask.det_l4 {
                            let det_lo = f64x2_pmax(f64x2_neg(d1_lo), zero_d);
                            let det_hi = f64x2_pmax(f64x2_neg(d1_hi), zero_d);
                            if mask.det_l1 {
                                v_ed0 = f64x2_add(v_ed0, f64x2_add(det_lo, det_hi));
                            }
                            if mask.det_l4 {
                                let d2l = f64x2_mul(det_lo, det_lo);
                                let d2h = f64x2_mul(det_hi, det_hi);
                                v_ed1 = f64x2_add(v_ed1, f64x2_add(f64x2_mul(d2l, d2l), f64x2_mul(d2h, d2h)));
                            }
                        }
                    }
                    x += 4;
                }
                ss0 += f64x2_extract_lane::<0>(v_ss0) + f64x2_extract_lane::<1>(v_ss0);
                ss1 += f64x2_extract_lane::<0>(v_ss1) + f64x2_extract_lane::<1>(v_ss1);
                ea0 += f64x2_extract_lane::<0>(v_ea0) + f64x2_extract_lane::<1>(v_ea0);
                ea1 += f64x2_extract_lane::<0>(v_ea1) + f64x2_extract_lane::<1>(v_ea1);
                ed0 += f64x2_extract_lane::<0>(v_ed0) + f64x2_extract_lane::<1>(v_ed0);
                ed1 += f64x2_extract_lane::<0>(v_ed1) + f64x2_extract_lane::<1>(v_ed1);
                w4
            };
            #[cfg(not(target_arch = "wasm32"))]
            let start = 0usize;
            for x in start..w {
                let mu1 = m1[x];
                let mu2 = m2[x];
                if need_ssim {
                    let mu22 = mu2 * mu2;
                    let mu12 = mu1 * mu2;
                    let dm = mu1 - mu2;
                    let num_m = fma_f32(-dm, dm, 1.0);
                    let num_s = 2.0 * (s12[x] - mu12) + K_C2;
                    let denom_s = v1[x] + (s22[x] - mu22) + K_C2;
                    let q = num_m * num_s / denom_s;
                    let d = floor_zero(1.0 - q as f64);
                    if mask.ssim_l1 { ss0 += d; }
                    if mask.ssim_l4 { ss1 += to4(d); }
                }
                if need_edge {
                    let d1 = (1.0 + (img2[x] - mu2).abs() as f64) / (1.0 + (img1[x] - mu1).abs() as f64) - 1.0;
                    if mask.art_l1 || mask.art_l4 {
                        let art = floor_zero(d1);
                        if mask.art_l1 { ea0 += art; }
                        if mask.art_l4 { ea1 += to4(art); }
                    }
                    if mask.det_l1 || mask.det_l4 {
                        let det = floor_zero(-d1);
                        if mask.det_l1 { ed0 += det; }
                        if mask.det_l4 { ed1 += to4(det); }
                    }
                }
            }
        }
    }

    ssim_sum[0] = ss0;
    ssim_sum[1] = ss1;
    edge_sum[0] = ea0;
    edge_sum[1] = ea1;
    edge_sum[2] = ed0;
    edge_sum[3] = ed1;
}

/// Per-channel vertical blur bank for one scale.
struct ChannelBlurs {
    mask: ChannelMask,
    mu1: Option<VertBlur>,
    mu2: Option<VertBlur>,
    s11: Option<VertBlur>,
    s22: Option<VertBlur>,
    s12: Option<VertBlur>,
}

impl ChannelBlurs {
    fn new(mask: ChannelMask, aligned_w: usize, h: usize) -> Self {
        let active = mask.active();
        let ssim = mask.need_ssim();
        Self {
            mask,
            mu1: active.then(|| VertBlur::new(aligned_w, h)),
            mu2: active.then(|| VertBlur::new(aligned_w, h)),
            s11: ssim.then(|| VertBlur::new(aligned_w, h)),
            s22: ssim.then(|| VertBlur::new(aligned_w, h)),
            s12: ssim.then(|| VertBlur::new(aligned_w, h)),
        }
    }

    fn reset(&mut self) {
        if let Some(v) = &mut self.mu1 { v.reset(); }
        if let Some(v) = &mut self.mu2 { v.reset(); }
        if let Some(v) = &mut self.s11 { v.reset(); }
        if let Some(v) = &mut self.s22 { v.reset(); }
        if let Some(v) = &mut self.s12 { v.reset(); }
    }
}

/// Complete streaming state for one pyramid scale.
struct ScaleState {
    w: usize,
    h: usize,
    aligned_w: usize,
    padded_w: usize,
    /// Saved even-row linear buffers for 2×2 box downsampling to next scale.
    even_lin1: [Vec<f32>; 3],
    even_lin2: [Vec<f32>; 3],
    /// 8-row ring of padded XYB rows per channel (`8 * padded_w`).
    xyb1_ring: [Vec<f32>; 3],
    xyb2_ring: [Vec<f32>; 3],
    blurs: [ChannelBlurs; 3],
    /// 4-row scratch for vertical blur outputs (`4 * aligned_w`).
    row_mu1: Vec<f32>,
    row_mu2: Vec<f32>,
    row_s11: Vec<f32>,
    row_s22: Vec<f32>,
    row_s12: Vec<f32>,
    /// Accumulators per channel.
    ssim_sum: [[f64; 2]; 3],
    edge_sum: [[f64; 4]; 3],
    /// Number of rows pushed so far and next vertical output row `n`.
    pushed: usize,
    batch_start: usize,
    next_v_n: isize,
}

impl ScaleState {
    fn new(scale: usize, num_scales: usize, w: usize, h: usize, has_next: bool) -> Self {
        let aligned_w = (w + 3) & !3;
        let padded_w = aligned_w + 24;
        let even_len = if has_next { w + 1 } else { 0 };
        let masks = [
            ChannelMask::for_channel_scale(0, scale, num_scales),
            ChannelMask::for_channel_scale(1, scale, num_scales),
            ChannelMask::for_channel_scale(2, scale, num_scales),
        ];
        Self {
            w,
            h,
            aligned_w,
            padded_w,
            even_lin1: [vec![0.0; even_len], vec![0.0; even_len], vec![0.0; even_len]],
            even_lin2: [vec![0.0; even_len], vec![0.0; even_len], vec![0.0; even_len]],
            xyb1_ring: [
                if masks[0].active() { vec![0.0; 8 * padded_w] } else { Vec::new() },
                if masks[1].active() { vec![0.0; 8 * padded_w] } else { Vec::new() },
                if masks[2].active() { vec![0.0; 8 * padded_w] } else { Vec::new() },
            ],
            xyb2_ring: [
                if masks[0].active() { vec![0.0; 8 * padded_w] } else { Vec::new() },
                if masks[1].active() { vec![0.0; 8 * padded_w] } else { Vec::new() },
                if masks[2].active() { vec![0.0; 8 * padded_w] } else { Vec::new() },
            ],
            blurs: [
                ChannelBlurs::new(masks[0], aligned_w, h),
                ChannelBlurs::new(masks[1], aligned_w, h),
                ChannelBlurs::new(masks[2], aligned_w, h),
            ],
            row_mu1: vec![0.0; 4 * aligned_w],
            row_mu2: vec![0.0; 4 * aligned_w],
            row_s11: vec![0.0; 4 * aligned_w],
            row_s22: vec![0.0; 4 * aligned_w],
            row_s12: vec![0.0; 4 * aligned_w],
            ssim_sum: [[0.0; 2]; 3],
            edge_sum: [[0.0; 4]; 3],
            pushed: 0,
            batch_start: 0,
            next_v_n: -4,
        }
    }

    fn reset(&mut self) {
        for b in &mut self.blurs {
            b.reset();
        }
        self.ssim_sum = [[0.0; 2]; 3];
        self.edge_sum = [[0.0; 4]; 3];
        self.pushed = 0;
        self.batch_start = 0;
        self.next_v_n = -4;
    }

    /// Flush buffered rows `[batch_start..pushed)` through horizontal blur and advance vertical blur.
    fn flush_batch(&mut self, gc: &GaussCoeffs, scale_idx: usize, mode: &mut RefMode<'_>) {
        let count = self.pushed - self.batch_start;
        if count == 0 {
            return;
        }
        let y0 = self.batch_start;
        let w = self.w;
        let pw = self.padded_w;
        let aw = self.aligned_w;
        let cached = mode.is_cached();

        for c in 0..3 {
            let cb = &mut self.blurs[c];
            if !cb.mask.active() {
                continue;
            }
            let r1 = &self.xyb1_ring[c];
            let r2 = &self.xyb2_ring[c];
            let slot = |k: usize| ((y0 + k.min(count - 1)) & 7) * pw;
            let a2 = [
                &r2[slot(0)..slot(0) + pw],
                &r2[slot(1)..slot(1) + pw],
                &r2[slot(2)..slot(2) + pw],
                &r2[slot(3)..slot(3) + pw],
            ];
            let mut eq2 = [false; 4];
            for k in 0..count {
                let y = y0 + k;
                if y > 0 {
                    let prev = ((y - 1) & 7) * pw + PAD;
                    let cur = (y & 7) * pw + PAD;
                    eq2[k] = r2[cur..cur + w] == r2[prev..prev + w];
                }
            }
            let need_r1 = !cached || cb.mask.need_ssim();
            let mut eq1 = [false; 4];
            if need_r1 {
                match mode {
                    RefMode::Cached(cache) => {
                        if let ChannelRefCache::Full { eq1: cached_eq1, .. } = &cache.scales[scale_idx][c] {
                            for k in 0..count {
                                eq1[k] = cached_eq1[y0 + k] != 0;
                            }
                        }
                    }
                    RefMode::Build(cache) => {
                        for k in 0..count {
                            let y = y0 + k;
                            if y > 0 {
                                let prev = ((y - 1) & 7) * pw + PAD;
                                let cur = (y & 7) * pw + PAD;
                                eq1[k] = r1[cur..cur + w] == r1[prev..prev + w];
                            }
                        }
                        if let ChannelRefCache::Full { eq1: cached_eq1, .. } = &mut cache.scales[scale_idx][c] {
                            for k in 0..count {
                                cached_eq1[y0 + k] = eq1[k] as u8;
                            }
                        }
                    }
                    RefMode::StreamOnly => {
                        for k in 0..count {
                            let y = y0 + k;
                            if y > 0 {
                                let prev = ((y - 1) & 7) * pw + PAD;
                                let cur = (y & 7) * pw + PAD;
                                eq1[k] = r1[cur..cur + w] == r1[prev..prev + w];
                            }
                        }
                    }
                }
            }

            if !cached {
                let a1 = [
                    &r1[slot(0)..slot(0) + pw],
                    &r1[slot(1)..slot(1) + pw],
                    &r1[slot(2)..slot(2) + pw],
                    &r1[slot(3)..slot(3) + pw],
                ];
                horiz_blur_4rows::<false>(gc, a1, a1, eq1, &mut cb.mu1.as_mut().unwrap().ring, w, aw, y0, count);
                horiz_blur_4rows::<false>(gc, a2, a2, eq2, &mut cb.mu2.as_mut().unwrap().ring, w, aw, y0, count);
                if cb.mask.need_ssim() {
                    let eq12 = [eq1[0] && eq2[0], eq1[1] && eq2[1], eq1[2] && eq2[2], eq1[3] && eq2[3]];
                    horiz_blur_4rows::<true>(gc, a1, a1, eq1, &mut cb.s11.as_mut().unwrap().ring, w, aw, y0, count);
                    horiz_blur_4rows::<true>(gc, a2, a2, eq2, &mut cb.s22.as_mut().unwrap().ring, w, aw, y0, count);
                    horiz_blur_4rows::<true>(gc, a1, a2, eq12, &mut cb.s12.as_mut().unwrap().ring, w, aw, y0, count);
                }
            } else {
                horiz_blur_4rows::<false>(gc, a2, a2, eq2, &mut cb.mu2.as_mut().unwrap().ring, w, aw, y0, count);
                if cb.mask.need_ssim() {
                    let a1 = [
                        &r1[slot(0)..slot(0) + pw],
                        &r1[slot(1)..slot(1) + pw],
                        &r1[slot(2)..slot(2) + pw],
                        &r1[slot(3)..slot(3) + pw],
                    ];
                    let eq12 = [eq1[0] && eq2[0], eq1[1] && eq2[1], eq1[2] && eq2[2], eq1[3] && eq2[3]];
                    horiz_blur_4rows::<true>(gc, a2, a2, eq2, &mut cb.s22.as_mut().unwrap().ring, w, aw, y0, count);
                    horiz_blur_4rows::<true>(gc, a1, a2, eq12, &mut cb.s12.as_mut().unwrap().ring, w, aw, y0, count);
                }
            }
        }
        self.batch_start = self.pushed;

        let max_n = self.pushed as isize - 5;
        self.advance_vertical(gc, max_n, scale_idx, mode);
    }

    fn advance_vertical(&mut self, gc: &GaussCoeffs, max_n: isize, scale_idx: usize, mode: &mut RefMode<'_>) {
        let pw = self.padded_w;
        let aw = self.aligned_w;
        let w = self.w;
        let h_i = self.h as isize;
        let cached = mode.is_cached();

        while self.next_v_n <= max_n {
            let n = self.next_v_n;
            if n >= 6 && n + 3 <= max_n && n + 7 < h_i {
                for c in 0..3 {
                    let cb = &mut self.blurs[c];
                    if !cb.mask.active() {
                        continue;
                    }
                    if !cached {
                        cb.mu1.as_mut().unwrap().step_4rows_interior(gc, n, &mut self.row_mu1);
                    }
                    cb.mu2.as_mut().unwrap().step_4rows_interior(gc, n, &mut self.row_mu2);
                    if cb.mask.need_ssim() {
                        if !cached {
                            cb.s11.as_mut().unwrap().step_4rows_interior(gc, n, &mut self.row_s11);
                        }
                        cb.s22.as_mut().unwrap().step_4rows_interior(gc, n, &mut self.row_s22);
                        cb.s12.as_mut().unwrap().step_4rows_interior(gc, n, &mut self.row_s12);
                    }
                    for k in 0..4 {
                        let y = n as usize + k;
                        let roff = k * aw;
                        let xoff = (y & 7) * pw + PAD;
                        match mode {
                            RefMode::StreamOnly => {
                                accumulate_maps_row(
                                    cb.mask,
                                    &self.xyb1_ring[c][xoff..xoff + w],
                                    &self.xyb2_ring[c][xoff..xoff + w],
                                    &self.row_mu1[roff..roff + w],
                                    &self.row_mu2[roff..roff + w],
                                    &self.row_s11[roff..roff + w],
                                    &self.row_s22[roff..roff + w],
                                    &self.row_s12[roff..roff + w],
                                    w,
                                    &mut self.ssim_sum[c],
                                    &mut self.edge_sum[c],
                                );
                            }
                            RefMode::Build(ref mut cache) => {
                                let img1 = &self.xyb1_ring[c][xoff..xoff + w];
                                let m1 = &self.row_mu1[roff..roff + w];
                                let s11 = &self.row_s11[roff..roff + w];
                                cache.scales[scale_idx][c].record_row(y, w, img1, m1, s11);
                                accumulate_maps_row(
                                    cb.mask,
                                    img1,
                                    &self.xyb2_ring[c][xoff..xoff + w],
                                    m1,
                                    &self.row_mu2[roff..roff + w],
                                    s11,
                                    &self.row_s22[roff..roff + w],
                                    &self.row_s12[roff..roff + w],
                                    w,
                                    &mut self.ssim_sum[c],
                                    &mut self.edge_sum[c],
                                );
                            }
                            RefMode::Cached(cache) => {
                                accumulate_maps_row_cached(
                                    cb.mask,
                                    &cache.scales[scale_idx][c],
                                    y,
                                    &self.xyb2_ring[c][xoff..xoff + w],
                                    &self.row_mu2[roff..roff + w],
                                    &self.row_s22[roff..roff + w],
                                    &self.row_s12[roff..roff + w],
                                    w,
                                    &mut self.ssim_sum[c],
                                    &mut self.edge_sum[c],
                                );
                            }
                        }
                    }
                }
                self.next_v_n += 4;
                continue;
            }

            for c in 0..3 {
                let cb = &mut self.blurs[c];
                if !cb.mask.active() {
                    continue;
                }
                if !cached {
                    cb.mu1.as_mut().unwrap().step(gc, n, &mut self.row_mu1[..aw]);
                }
                cb.mu2.as_mut().unwrap().step(gc, n, &mut self.row_mu2[..aw]);
                if cb.mask.need_ssim() {
                    if !cached {
                        cb.s11.as_mut().unwrap().step(gc, n, &mut self.row_s11[..aw]);
                    }
                    cb.s22.as_mut().unwrap().step(gc, n, &mut self.row_s22[..aw]);
                    cb.s12.as_mut().unwrap().step(gc, n, &mut self.row_s12[..aw]);
                }
                if n >= 0 {
                    let y = n as usize;
                    let off = (y & 7) * pw + PAD;
                    match mode {
                        RefMode::StreamOnly => {
                            accumulate_maps_row(
                                cb.mask,
                                &self.xyb1_ring[c][off..off + w],
                                &self.xyb2_ring[c][off..off + w],
                                &self.row_mu1[..w],
                                &self.row_mu2[..w],
                                &self.row_s11[..w],
                                &self.row_s22[..w],
                                &self.row_s12[..w],
                                w,
                                &mut self.ssim_sum[c],
                                &mut self.edge_sum[c],
                            );
                        }
                        RefMode::Build(ref mut cache) => {
                            let img1 = &self.xyb1_ring[c][off..off + w];
                            let m1 = &self.row_mu1[..w];
                            let s11 = &self.row_s11[..w];
                            cache.scales[scale_idx][c].record_row(y, w, img1, m1, s11);
                            accumulate_maps_row(
                                cb.mask,
                                img1,
                                &self.xyb2_ring[c][off..off + w],
                                m1,
                                &self.row_mu2[..w],
                                s11,
                                &self.row_s22[..w],
                                &self.row_s12[..w],
                                w,
                                &mut self.ssim_sum[c],
                                &mut self.edge_sum[c],
                            );
                        }
                        RefMode::Cached(cache) => {
                            accumulate_maps_row_cached(
                                cb.mask,
                                &cache.scales[scale_idx][c],
                                y,
                                &self.xyb2_ring[c][off..off + w],
                                &self.row_mu2[..w],
                                &self.row_s22[..w],
                                &self.row_s12[..w],
                                w,
                                &mut self.ssim_sum[c],
                                &mut self.edge_sum[c],
                            );
                        }
                    }
                }
            }
            self.next_v_n += 1;
        }
    }

    fn finish(&mut self, gc: &GaussCoeffs, scale_idx: usize, mode: &mut RefMode<'_>) -> ([f64; 6], [f64; 12]) {
        self.flush_batch(gc, scale_idx, mode);
        let max_n = self.h as isize - 1;
        self.advance_vertical(gc, max_n, scale_idx, mode);
        let inv = 1.0 / (self.w * self.h) as f64;
        let mut avg_ssim = [0.0f64; 6];
        let mut avg_edge = [0.0f64; 12];
        for c in 0..3 {
            avg_ssim[c * 2] = inv * self.ssim_sum[c][0];
            avg_ssim[c * 2 + 1] = (inv * self.ssim_sum[c][1]).sqrt().sqrt();
            avg_edge[c * 4] = inv * self.edge_sum[c][0];
            avg_edge[c * 4 + 1] = (inv * self.edge_sum[c][1]).sqrt().sqrt();
            avg_edge[c * 4 + 2] = inv * self.edge_sum[c][2];
            avg_edge[c * 4 + 3] = (inv * self.edge_sum[c][3]).sqrt().sqrt();
        }
        (avg_ssim, avg_edge)
    }
}

/// Reusable workspace across repeated scorings of the same dimensions (and across both alpha passes).
struct Workspace {
    gc: GaussCoeffs,
    scales: Vec<ScaleState>,
    /// Temporary linear row buffers per scale for downsampling & row generation.
    lin1: Vec<[Vec<f32>; 3]>,
    lin2: Vec<[Vec<f32>; 3]>,
}

impl Workspace {
    fn new(pw: usize, ph: usize) -> Self {
        let mut dims = Vec::with_capacity(NUM_SCALES);
        let (mut w, mut h) = (pw, ph);
        let (mut gw, mut gh) = (pw, ph);
        for _ in 0..NUM_SCALES {
            if gw < 8 || gh < 8 {
                break;
            }
            dims.push((w, h));
            gw = w;
            gh = h;
            w = w.div_ceil(2);
            h = h.div_ceil(2);
        }
        let n = dims.len();
        let scales = dims
            .iter()
            .enumerate()
            .map(|(s, &(sw, sh))| ScaleState::new(s, n, sw, sh, s + 1 < n))
            .collect();
        let lin1 = dims
            .iter()
            .map(|&(sw, _)| [vec![0.0; sw + 1], vec![0.0; sw + 1], vec![0.0; sw + 1]])
            .collect();
        let lin2 = dims
            .iter()
            .map(|&(sw, _)| [vec![0.0; sw + 1], vec![0.0; sw + 1], vec![0.0; sw + 1]])
            .collect();
        Self { gc: gauss_coeffs_1_5(), scales, lin1, lin2 }
    }

    fn reset(&mut self) {
        for s in &mut self.scales {
            s.reset();
        }
    }

    /// Push row `y` at scale `s` where `lin2[s]` (and `lin1[s]` when not cached) are populated.
    /// If `xyb_ready` is true (scale 0 fast LUT path), `xyb_ring` for row `y` is already filled.
    fn push_scale_row(&mut self, s: usize, xyb_ready1: bool, xyb_ready2: bool, mode: &mut RefMode<'_>) {
        let num_scales = self.scales.len();
        let y = self.scales[s].pushed;
        let w = self.scales[s].w;
        let h = self.scales[s].h;
        let pw = self.scales[s].padded_w;
        let slot_off = (y & 7) * pw;
        let cached = mode.is_cached();

        if let RefMode::Cached(cache) = mode {
            // Load cached `xyb1` row only for SSIM-active channels (needed for `s12 = blur(xyb1 * xyb2)`).
            let row_off = y * w;
            for c in 0..3 {
                if let ChannelRefCache::Full { xyb1, .. } = &cache.scales[s][c] {
                    self.scales[s].xyb1_ring[c][slot_off + PAD..slot_off + PAD + w]
                        .copy_from_slice(&xyb1[row_off..row_off + w]);
                }
            }
        } else if !xyb_ready1 {
            let [ref mut r0, ref mut r1, ref mut r2] = self.scales[s].xyb1_ring;
            if !r0.is_empty() && !r1.is_empty() && !r2.is_empty() {
                let src = [&self.lin1[s][0][..], &self.lin1[s][1][..], &self.lin1[s][2][..]];
                lin_row_to_xyb(
                    &src,
                    [
                        &mut r0[slot_off..slot_off + pw],
                        &mut r1[slot_off..slot_off + pw],
                        &mut r2[slot_off..slot_off + pw],
                    ],
                    w,
                );
            } else {
                // Scale 5 has channel 1 inactive; convert one pixel at a time into active channels only.
                for i in 0..w {
                    let p = linear_rgb_to_xyb(self.lin1[s][0][i], self.lin1[s][1][i], self.lin1[s][2][i]);
                    if !r0.is_empty() { r0[slot_off + PAD + i] = p[0]; }
                    if !r1.is_empty() { r1[slot_off + PAD + i] = p[1]; }
                    if !r2.is_empty() { r2[slot_off + PAD + i] = p[2]; }
                }
            }
        }
        if !xyb_ready2 {
            let [ref mut r0, ref mut r1, ref mut r2] = self.scales[s].xyb2_ring;
            if !r0.is_empty() && !r1.is_empty() && !r2.is_empty() {
                let src = [&self.lin2[s][0][..], &self.lin2[s][1][..], &self.lin2[s][2][..]];
                lin_row_to_xyb(
                    &src,
                    [
                        &mut r0[slot_off..slot_off + pw],
                        &mut r1[slot_off..slot_off + pw],
                        &mut r2[slot_off..slot_off + pw],
                    ],
                    w,
                );
            } else {
                for i in 0..w {
                    let p = linear_rgb_to_xyb(self.lin2[s][0][i], self.lin2[s][1][i], self.lin2[s][2][i]);
                    if !r0.is_empty() { r0[slot_off + PAD + i] = p[0]; }
                    if !r1.is_empty() { r1[slot_off + PAD + i] = p[1]; }
                    if !r2.is_empty() { r2[slot_off + PAD + i] = p[2]; }
                }
            }
        }

        // Cascade 2×2 box downsample to scale s + 1 before advancing.
        let mut emit_next = false;
        if s + 1 < num_scales {
            let nw = self.scales[s + 1].w;
            if y & 1 == 0 {
                for c in 0..3 {
                    if !cached {
                        self.scales[s].even_lin1[c][..=w].copy_from_slice(&self.lin1[s][c][..=w]);
                    }
                    self.scales[s].even_lin2[c][..=w].copy_from_slice(&self.lin2[s][c][..=w]);
                }
                if y + 1 == h {
                    // Odd height: last row pairs with itself.
                    for c in 0..3 {
                        if !cached {
                            downsample_pair(&self.scales[s].even_lin1[c], &self.scales[s].even_lin1[c], &mut self.lin1[s + 1][c], nw);
                        }
                        downsample_pair(&self.scales[s].even_lin2[c], &self.scales[s].even_lin2[c], &mut self.lin2[s + 1][c], nw);
                    }
                    emit_next = true;
                }
            } else {
                if !cached {
                    let (lo1, hi1) = self.lin1.split_at_mut(s + 1);
                    for c in 0..3 {
                        downsample_pair(&self.scales[s].even_lin1[c], &lo1[s][c], &mut hi1[0][c], nw);
                    }
                }
                let (lo2, hi2) = self.lin2.split_at_mut(s + 1);
                for c in 0..3 {
                    downsample_pair(&self.scales[s].even_lin2[c], &lo2[s][c], &mut hi2[0][c], nw);
                }
                emit_next = true;
            }
        }

        self.scales[s].pushed += 1;
        if self.scales[s].pushed - self.scales[s].batch_start == 4 {
            let gc = self.gc;
            self.scales[s].flush_batch(&gc, s, mode);
        }

        if emit_next {
            self.push_scale_row(s + 1, false, false, mode);
        }
    }

    fn finish_score(&mut self, mode: &mut RefMode<'_>) -> f64 {
        let gc = self.gc;
        let mut results = Vec::with_capacity(self.scales.len());
        for (idx, s) in self.scales.iter_mut().enumerate() {
            results.push(s.finish(&gc, idx, mode));
        }
        let mut ssim = 0.0f64;
        let mut wi = 0usize;
        for c in 0..3 {
            for (avg_ssim, avg_edge) in &results {
                for n in 0..2 {
                    ssim += WEIGHT[wi] * avg_ssim[c * 2 + n].abs();
                    wi += 1;
                    ssim += WEIGHT[wi] * avg_edge[c * 4 + n].abs();
                    wi += 1;
                    ssim += WEIGHT[wi] * avg_edge[c * 4 + n + 2].abs();
                    wi += 1;
                }
            }
        }
        ssim *= 0.956_238_261_683_484_4;
        let ssim = 2.326_765_642_916_932 * ssim
            - 0.020_884_521_182_843_837 * ssim * ssim
            + 6.248_496_625_763_138e-05 * ssim * ssim * ssim;
        // A sum of weighted absolute values: zero means no difference at all, and anything that isn't a
        // number has to stay one, never a perfect score.
        if ssim == 0.0 {
            100.0
        } else {
            100.0 - 10.0 * libm::pow(ssim, 0.627_633_646_783_138_7)
        }
    }
}

/// Prepared LUTs for a single side during one background pass.
enum SideLut {
    Rgb,
    Gray {
        xyb: [[f32; 3]; 256],
    },
    RgbaOpaque,
    RgbaAlpha {
        bg: f32,
        bg_lin: f32,
        blended: Vec<f32>,
    },
    Indexed {
        lin: [[f32; 3]; 256],
        xyb: [[f32; 3]; 256],
    },
}

impl SideLut {
    fn new(input: ImageInput<'_>, bg: Option<f32>) -> Self {
        match input {
            ImageInput::Rgb(_) => SideLut::Rgb,
            ImageInput::Gray(_) => {
                let mut xyb = [[0.0f32; 3]; 256];
                for v in 0..256 {
                    let l = LINEAR_LUT_U8[v];
                    xyb[v] = linear_rgb_to_xyb(l, l, l);
                }
                SideLut::Gray { xyb }
            }
            ImageInput::Rgba(_) => match bg {
                None => SideLut::RgbaOpaque,
                Some(bg) => SideLut::RgbaAlpha {
                    bg,
                    bg_lin: srgb_to_linear_f32(bg),
                    blended: vec![f32::NAN; 256 * 256],
                },
            },
            ImageInput::Indexed { palette, .. } => {
                let mut lin = [[0.0f32; 3]; 256];
                let mut xyb = [[0.0f32; 3]; 256];
                let bg_val = bg.unwrap_or(0.5);
                let bg_lin = bg.map(srgb_to_linear_f32).unwrap_or(0.0);
                for (i, c) in palette.iter().enumerate() {
                    let l = if bg.is_none() || c.a == 255 {
                        [LINEAR_LUT_U8[c.r as usize], LINEAR_LUT_U8[c.g as usize], LINEAR_LUT_U8[c.b as usize]]
                    } else if c.a == 0 {
                        [bg_lin, bg_lin, bg_lin]
                    } else {
                        let af = c.a as f32 * (1.0 / 255.0);
                        let inv = (1.0 - af) * bg_val;
                        [
                            srgb_to_linear_f32(af * (c.r as f32 * (1.0 / 255.0)) + inv),
                            srgb_to_linear_f32(af * (c.g as f32 * (1.0 / 255.0)) + inv),
                            srgb_to_linear_f32(af * (c.b as f32 * (1.0 / 255.0)) + inv),
                        ]
                    };
                    lin[i] = l;
                    xyb[i] = linear_rgb_to_xyb(l[0], l[1], l[2]);
                }
                SideLut::Indexed { lin, xyb }
            }
        }
    }

    #[inline(always)]
    fn xyb_precomputed(&self) -> bool {
        matches!(self, SideLut::Gray { .. } | SideLut::Indexed { .. })
    }

    /// Fill `lin[0..3][0..=pw]` (and `xyb_ring[0..3]` at `slot_off + PAD` if `xyb_precomputed()`)
    /// for source row `sy`, applying horizontal enlargement `factor` and reflect-padding `ew -> pw`.
    fn fill_row(
        &mut self,
        input: ImageInput<'_>,
        ow: usize,
        sy: usize,
        factor: usize,
        ew: usize,
        pw: usize,
        lin: &mut [Vec<f32>; 3],
        xyb_ring: &mut [Vec<f32>; 3],
        slot_off: usize,
    ) {
        let direct = factor == 1 && ew == pw;
        let xyb_off = slot_off + PAD;
        match (input, self) {
            (ImageInput::Rgb(bytes), SideLut::Rgb) => {
                let row = &bytes[sy * ow * 3..(sy + 1) * ow * 3];
                if direct {
                    let [ref mut l0, ref mut l1, ref mut l2] = *lin;
                    let (p0, p1, p2) = (l0.as_mut_ptr(), l1.as_mut_ptr(), l2.as_mut_ptr());
                    let rp = row.as_ptr();
                    let lut = LINEAR_LUT_U8.as_ptr();
                    unsafe {
                        for x in 0..ow {
                            let p = x * 3;
                            *p0.add(x) = *lut.add(*rp.add(p) as usize);
                            *p1.add(x) = *lut.add(*rp.add(p + 1) as usize);
                            *p2.add(x) = *lut.add(*rp.add(p + 2) as usize);
                        }
                    }
                } else {
                    for x in 0..pw {
                        let sx = reflect_index(x, ew) / factor;
                        let p = sx * 3;
                        lin[0][x] = LINEAR_LUT_U8[row[p] as usize];
                        lin[1][x] = LINEAR_LUT_U8[row[p + 1] as usize];
                        lin[2][x] = LINEAR_LUT_U8[row[p + 2] as usize];
                    }
                }
            }
            (ImageInput::Gray(bytes), SideLut::Gray { xyb }) => {
                let row = &bytes[sy * ow..(sy + 1) * ow];
                if direct {
                    for x in 0..ow {
                        let g = row[x] as usize;
                        let l = LINEAR_LUT_U8[g];
                        lin[0][x] = l;
                        lin[1][x] = l;
                        lin[2][x] = l;
                        let p = xyb[g];
                        xyb_ring[0][xyb_off + x] = p[0];
                        xyb_ring[1][xyb_off + x] = p[1];
                        xyb_ring[2][xyb_off + x] = p[2];
                    }
                } else {
                    for x in 0..pw {
                        let g = row[reflect_index(x, ew) / factor] as usize;
                        let l = LINEAR_LUT_U8[g];
                        lin[0][x] = l;
                        lin[1][x] = l;
                        lin[2][x] = l;
                        let p = xyb[g];
                        xyb_ring[0][xyb_off + x] = p[0];
                        xyb_ring[1][xyb_off + x] = p[1];
                        xyb_ring[2][xyb_off + x] = p[2];
                    }
                }
            }
            (ImageInput::Rgba(pixels), SideLut::RgbaOpaque) => {
                let row = &pixels[sy * ow..(sy + 1) * ow];
                if direct {
                    let [ref mut l0, ref mut l1, ref mut l2] = *lin;
                    let (p0, p1, p2) = (l0.as_mut_ptr(), l1.as_mut_ptr(), l2.as_mut_ptr());
                    let rp = row.as_ptr();
                    let lut = LINEAR_LUT_U8.as_ptr();
                    unsafe {
                        for x in 0..ow {
                            let c = *rp.add(x);
                            *p0.add(x) = *lut.add(c.r as usize);
                            *p1.add(x) = *lut.add(c.g as usize);
                            *p2.add(x) = *lut.add(c.b as usize);
                        }
                    }
                } else {
                    for x in 0..pw {
                        let c = row[reflect_index(x, ew) / factor];
                        lin[0][x] = LINEAR_LUT_U8[c.r as usize];
                        lin[1][x] = LINEAR_LUT_U8[c.g as usize];
                        lin[2][x] = LINEAR_LUT_U8[c.b as usize];
                    }
                }
            }
            (ImageInput::Rgba(pixels), SideLut::RgbaAlpha { bg, bg_lin, blended }) => {
                let row = &pixels[sy * ow..(sy + 1) * ow];
                let bg = *bg;
                let bg_lin = *bg_lin;
                let mut blend = |a: u8, ch: u8| -> f32 {
                    let k = ((a as usize) << 8) | ch as usize;
                    let v = blended[k];
                    if !v.is_nan() {
                        return v;
                    }
                    let af = a as f32 * (1.0 / 255.0);
                    let res = srgb_to_linear_f32(af * (ch as f32 * (1.0 / 255.0)) + (1.0 - af) * bg);
                    blended[k] = res;
                    res
                };
                if direct {
                    for x in 0..ow {
                        let c = row[x];
                        if c.a == 255 {
                            lin[0][x] = LINEAR_LUT_U8[c.r as usize];
                            lin[1][x] = LINEAR_LUT_U8[c.g as usize];
                            lin[2][x] = LINEAR_LUT_U8[c.b as usize];
                        } else if c.a == 0 {
                            lin[0][x] = bg_lin;
                            lin[1][x] = bg_lin;
                            lin[2][x] = bg_lin;
                        } else {
                            lin[0][x] = blend(c.a, c.r);
                            lin[1][x] = blend(c.a, c.g);
                            lin[2][x] = blend(c.a, c.b);
                        }
                    }
                } else {
                    for x in 0..pw {
                        let c = row[reflect_index(x, ew) / factor];
                        if c.a == 255 {
                            lin[0][x] = LINEAR_LUT_U8[c.r as usize];
                            lin[1][x] = LINEAR_LUT_U8[c.g as usize];
                            lin[2][x] = LINEAR_LUT_U8[c.b as usize];
                        } else if c.a == 0 {
                            lin[0][x] = bg_lin;
                            lin[1][x] = bg_lin;
                            lin[2][x] = bg_lin;
                        } else {
                            lin[0][x] = blend(c.a, c.r);
                            lin[1][x] = blend(c.a, c.g);
                            lin[2][x] = blend(c.a, c.b);
                        }
                    }
                }
            }
            (ImageInput::Indexed { indices, .. }, SideLut::Indexed { lin: pal_lin, xyb: pal_xyb }) => {
                let row = &indices[sy * ow..(sy + 1) * ow];
                if direct {
                    let [ref mut l0, ref mut l1, ref mut l2] = *lin;
                    let [ref mut x0, ref mut x1, ref mut x2] = *xyb_ring;
                    unsafe {
                        let (pl0, pl1, pl2) = (l0.as_mut_ptr(), l1.as_mut_ptr(), l2.as_mut_ptr());
                        let (px0, px1, px2) = (x0.as_mut_ptr().add(xyb_off), x1.as_mut_ptr().add(xyb_off), x2.as_mut_ptr().add(xyb_off));
                        let rp = row.as_ptr();
                        for x in 0..ow {
                            let idx = *rp.add(x) as usize;
                            let l = *pal_lin.get_unchecked(idx);
                            let p = *pal_xyb.get_unchecked(idx);
                            *pl0.add(x) = l[0];
                            *pl1.add(x) = l[1];
                            *pl2.add(x) = l[2];
                            *px0.add(x) = p[0];
                            *px1.add(x) = p[1];
                            *px2.add(x) = p[2];
                        }
                    }
                } else {
                    for x in 0..pw {
                        let idx = row[reflect_index(x, ew) / factor] as usize;
                        let l = pal_lin[idx];
                        let p = pal_xyb[idx];
                        lin[0][x] = l[0];
                        lin[1][x] = l[1];
                        lin[2][x] = l[2];
                        xyb_ring[0][xyb_off + x] = p[0];
                        xyb_ring[1][xyb_off + x] = p[1];
                        xyb_ring[2][xyb_off + x] = p[2];
                    }
                }
            }
            _ => unreachable!(),
        }
        // Clamp duplicate for odd width downsampling.
        for c in 0..3 {
            lin[c][pw] = lin[c][pw - 1];
        }
    }
}

/// Maximum memory budget for sparse reference caching on a single image (~25 MP opaque / ~12.5 MP alpha).
/// Larger inputs automatically stay on the ~14 MiB pure streaming path.
const REF_CACHE_MAX_BYTES: usize = 800 * 1024 * 1024;
/// Maximum total cache budget across all frames of an APNG animation.
const APNG_CACHE_MAX_BYTES: usize = 160 * 1024 * 1024;

fn score_pass(
    ws: &mut Workspace,
    src: ImageInput<'_>,
    dst: ImageInput<'_>,
    ow: usize,
    oh: usize,
    factor: usize,
    bg: Option<f32>,
    mode: &mut RefMode<'_>,
) -> f64 {
    ws.reset();
    let ew = ow * factor;
    let eh = oh * factor;
    let pw = ew.max(8);
    let ph = eh.max(8);
    let cached = mode.is_cached();
    let mut lut1 = (!cached).then(|| SideLut::new(src, bg));
    let mut lut2 = SideLut::new(dst, bg);
    let ready1 = lut1.as_ref().is_some_and(SideLut::xyb_precomputed);
    let ready2 = lut2.xyb_precomputed();
    let direct = factor == 1 && ew == pw && eh == ph;
    let padded_w = ws.scales[0].padded_w;

    if direct {
        for y in 0..ph {
            let slot_off = (y & 7) * padded_w;
            if let Some(l1) = &mut lut1 {
                l1.fill_row(src, ow, y, 1, ew, pw, &mut ws.lin1[0], &mut ws.scales[0].xyb1_ring, slot_off);
            }
            lut2.fill_row(dst, ow, y, 1, ew, pw, &mut ws.lin2[0], &mut ws.scales[0].xyb2_ring, slot_off);
            ws.push_scale_row(0, ready1, ready2, mode);
        }
    } else {
        let mut last_sy = usize::MAX;
        let mut last_slot_off = 0usize;
        for y in 0..ph {
            let sy = reflect_index(y, eh) / factor;
            let slot_off = (y & 7) * padded_w;
            if sy == last_sy {
                for c in 0..3 {
                    if !ws.scales[0].xyb2_ring[c].is_empty() {
                        if !cached {
                            ws.scales[0].xyb1_ring[c].copy_within(last_slot_off + PAD..last_slot_off + PAD + pw, slot_off + PAD);
                        }
                        ws.scales[0].xyb2_ring[c].copy_within(last_slot_off + PAD..last_slot_off + PAD + pw, slot_off + PAD);
                    }
                }
                ws.push_scale_row(0, true, true, mode);
            } else {
                if let Some(l1) = &mut lut1 {
                    l1.fill_row(src, ow, sy, factor, ew, pw, &mut ws.lin1[0], &mut ws.scales[0].xyb1_ring, slot_off);
                }
                lut2.fill_row(dst, ow, sy, factor, ew, pw, &mut ws.lin2[0], &mut ws.scales[0].xyb2_ring, slot_off);
                ws.push_scale_row(0, ready1, ready2, mode);
                last_sy = sy;
            }
            last_slot_off = slot_off;
        }
    }
    ws.finish_score(mode)
}

/// `x`, or zero if it's negative. NaN stays NaN, as in `f64x2_pmax(x, zero)`, where `f64::max` or
/// `f64x2_pmax(zero, x)` would make it zero: no difference.
#[inline(always)]
fn floor_zero(x: f64) -> f64 {
    if x < 0.0 {
        0.0
    } else {
        x
    }
}

/// The lower of two scores, or NaN if either is (`f64::min` would drop it).
pub(crate) fn lower(a: f64, b: f64) -> f64 {
    if a < b || a.is_nan() {
        a
    } else {
        b
    }
}

/// A small fixed comparison through the packed code above, over opaque and blended pixels, while the
/// reference cache is built and once it is read back. The host (src/blood.js) knows the result, and
/// uses no score on a machine that computes another.
pub(crate) fn self_check() -> f64 {
    const W: usize = 43;
    const H: usize = 24;
    let mut noise = 7u32;
    let source: Vec<RGBA> = (0..W * H)
        .map(|i| {
            let (x, y) = (i % W, i / W);
            noise = noise.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            RGBA { r: (x * 5) as u8, g: (y * 10) as u8, b: (noise >> 24) as u8, a: (255 - x * y / 8) as u8 }
        })
        .collect();
    let palette: Vec<RGBA> = (0..8).map(|i| RGBA { r: 28 * i, g: 32 * i, b: 128, a: 255 }).collect();
    let indices: Vec<u8> = source.iter().map(|p| p.g >> 5).collect();
    let (src, dst) = (ImageInput::Rgba(&source), ImageInput::Indexed { palette: &palette, indices: &indices });
    let mut ws = Workspace::new(W, H);
    let mut total = 0.0;
    for bg in [None, Some(0.1)] {
        let mut cache = PassRefCache::new(&ws);
        total += score_pass(&mut ws, src, dst, W, H, 1, bg, &mut RefMode::Build(&mut cache));
        total += score_pass(&mut ws, src, dst, W, H, 1, bg, &mut RefMode::Cached(&cache));
    }
    total
}

/// Score `dst` against `src` at original dimensions `(ow, oh)` using SSIMULACRA2.
/// Applies small-image enlargement (`SMALL_SIDE = 256`, factor `1..=8`), sub-8px
/// reflect-padding, and dual-background (`0.1` / `0.9`) alpha compositing.
pub(crate) fn score_pair(
    src: ImageInput<'_>,
    dst: ImageInput<'_>,
    ow: usize,
    oh: usize,
) -> Result<f64, crate::codec::Error> {
    if ow == 0 || oh == 0 {
        return Err("image width and height must be nonzero".into());
    }
    let factor = enlargement(ow, oh);
    let pw = (ow * factor).max(8);
    let ph = (oh * factor).max(8);
    let mut ws = Workspace::new(pw, ph);
    let mut mode = RefMode::StreamOnly;
    if src.has_alpha() || dst.has_alpha() {
        let lo = score_pass(&mut ws, src, dst, ow, oh, factor, Some(0.1), &mut mode);
        let hi = score_pass(&mut ws, src, dst, ow, oh, factor, Some(0.9), &mut mode);
        Ok(lower(lo, hi))
    } else {
        Ok(score_pass(&mut ws, src, dst, ow, oh, factor, None, &mut mode))
    }
}

struct RefSlot {
    passes: [Option<PassRefCache>; 2],
    alpha: Option<bool>,
}

impl RefSlot {
    fn new() -> Self {
        Self { passes: [None, None], alpha: None }
    }

    fn clear(&mut self) {
        self.passes = [None, None];
        self.alpha = None;
    }

    fn score_with(
        &mut self,
        ws: &mut Workspace,
        src: ImageInput<'_>,
        dst: ImageInput<'_>,
        ow: usize,
        oh: usize,
        factor: usize,
        has_alpha: bool,
        allow_cache: bool,
    ) -> f64 {
        if !allow_cache {
            let mut mode = RefMode::StreamOnly;
            return if has_alpha {
                let lo = score_pass(ws, src, dst, ow, oh, factor, Some(0.1), &mut mode);
                let hi = score_pass(ws, src, dst, ow, oh, factor, Some(0.9), &mut mode);
                lower(lo, hi)
            } else {
                score_pass(ws, src, dst, ow, oh, factor, None, &mut mode)
            };
        }
        if self.alpha != Some(has_alpha) {
            self.clear();
            self.alpha = Some(has_alpha);
        }
        let run_pass = |slot: &mut Option<PassRefCache>, ws: &mut Workspace, bg: Option<f32>| -> f64 {
            if let Some(cache) = slot.as_ref() {
                let mut mode = RefMode::Cached(cache);
                score_pass(ws, src, dst, ow, oh, factor, bg, &mut mode)
            } else {
                let mut cache = PassRefCache::new(ws);
                let score = {
                    let mut mode = RefMode::Build(&mut cache);
                    score_pass(ws, src, dst, ow, oh, factor, bg, &mut mode)
                };
                *slot = Some(cache);
                score
            }
        };
        if has_alpha {
            let lo = run_pass(&mut self.passes[0], ws, Some(0.1));
            let hi = run_pass(&mut self.passes[1], ws, Some(0.9));
            lower(lo, hi)
        } else {
            run_pass(&mut self.passes[0], ws, None)
        }
    }
}

/// Reusable streaming workspace with optional sparse reference cache (32 B/px opaque, 64 B/px alpha).
pub(crate) struct Scratch {
    ow: usize,
    oh: usize,
    factor: usize,
    ws: Workspace,
    pass_bytes: usize,
    single_ref: RefSlot,
    frame_refs: Vec<RefSlot>,
}

impl Scratch {
    pub(crate) fn new(ow: usize, oh: usize) -> Result<Self, crate::codec::Error> {
        if ow == 0 || oh == 0 {
            return Err("image width and height must be nonzero".into());
        }
        let factor = enlargement(ow, oh);
        let pw = (ow * factor).max(8);
        let ph = (oh * factor).max(8);
        let ws = Workspace::new(pw, ph);
        let pass_bytes = PassRefCache::byte_size(&ws);
        Ok(Self {
            ow,
            oh,
            factor,
            ws,
            pass_bytes,
            single_ref: RefSlot::new(),
            frame_refs: Vec::new(),
        })
    }

    /// Score `dst` against fixed single-frame `src`, caching reference planes within `REF_CACHE_MAX_BYTES`.
    pub(crate) fn score(&mut self, src: ImageInput<'_>, dst: ImageInput<'_>) -> f64 {
        let has_alpha = src.has_alpha() || dst.has_alpha();
        self.score_known_alpha(src, dst, has_alpha)
    }

    pub(crate) fn score_known_alpha(&mut self, src: ImageInput<'_>, dst: ImageInput<'_>, has_alpha: bool) -> f64 {
        let passes = if has_alpha { 2 } else { 1 };
        let allow = self.pass_bytes.saturating_mul(passes) <= REF_CACHE_MAX_BYTES;
        self.single_ref.score_with(&mut self.ws, src, dst, self.ow, self.oh, self.factor, has_alpha, allow)
    }

    /// Score one frame of an animation, caching per-frame reference planes within `APNG_CACHE_MAX_BYTES`.
    pub(crate) fn score_frame(
        &mut self,
        frame_idx: usize,
        total_frames: usize,
        src: ImageInput<'_>,
        dst: ImageInput<'_>,
    ) -> f64 {
        let has_alpha = src.has_alpha() || dst.has_alpha();
        let passes = if has_alpha { 2 } else { 1 };
        let total = self.pass_bytes.saturating_mul(passes).saturating_mul(total_frames);
        if total > APNG_CACHE_MAX_BYTES {
            return self.score_uncached(src, dst);
        }
        if self.frame_refs.len() < total_frames {
            self.frame_refs.resize_with(total_frames, RefSlot::new);
        }
        self.frame_refs[frame_idx].score_with(&mut self.ws, src, dst, self.ow, self.oh, self.factor, has_alpha, true)
    }

    /// One-off score without allocating or updating any reference cache (used by `verify()`).
    pub(crate) fn score_uncached(&mut self, src: ImageInput<'_>, dst: ImageInput<'_>) -> f64 {
        let mut mode = RefMode::StreamOnly;
        if src.has_alpha() || dst.has_alpha() {
            let lo = score_pass(&mut self.ws, src, dst, self.ow, self.oh, self.factor, Some(0.1), &mut mode);
            let hi = score_pass(&mut self.ws, src, dst, self.ow, self.oh, self.factor, Some(0.9), &mut mode);
            lower(lo, hi)
        } else {
            score_pass(&mut self.ws, src, dst, self.ow, self.oh, self.factor, None, &mut mode)
        }
    }
}

/// Reusable scorer holding a compact reference copy and reusable streaming workspace.
pub(crate) struct StreamScorer {
    source: OwnedImage,
    scratch: std::sync::Mutex<Scratch>,
}

impl StreamScorer {
    pub(crate) fn new(source: OwnedImage, ow: usize, oh: usize) -> Result<Self, crate::codec::Error> {
        let scratch = Scratch::new(ow, oh)?;
        Ok(Self {
            source,
            scratch: std::sync::Mutex::new(scratch),
        })
    }

    pub(crate) fn scored_pixels(&self) -> usize {
        let s = self.scratch.lock().unwrap();
        s.ow * s.oh * s.factor * s.factor
    }

    pub(crate) fn score_input(&self, dst: ImageInput<'_>) -> Result<f64, crate::codec::Error> {
        let src = self.source.as_input();
        let mut s = self.scratch.lock().unwrap();
        Ok(s.score(src, dst))
    }
}
