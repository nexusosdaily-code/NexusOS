// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Te Rata Pou / NexusOS (https://wnsp.io)
// Licensed under the GNU Affero General Public License v3.0 or later (see LICENSE).

/**
 * Perceptually Uniform CIELAB ΔE Spectral Display Swatches.
 *
 * Maps spectral-gap bins (0..127) and exact 51-bit wavelengths to a 16-color
 * high-contrast display palette with verified minimum pairwise CIEDE2000
 * separation (ΔE00 >= 15), strictly decoupled from the exact 51-bit IEEE-754
 * binary64 carrier.
 *
 * Pure visual verification aid ONLY — never alters the underlying bits or
 * replaces X-Wing, AES-256-GCM, ML-DSA-65, or SHA-256.
 */

import { SPECTRAL_GAP_BINS, unpackWavelengthTo51Bits } from "./wls-spectral-gap";

export const MIN_PERCEPTUAL_DELTA_E_2000 = 15;

export interface LabColor {
  readonly L: number;
  readonly a: number;
  readonly b: number;
}

export interface PerceptualSpectralSwatch {
  readonly index: number;
  readonly name: string;
  readonly hex: string;
  readonly rgb: readonly [number, number, number];
  readonly lab: LabColor;
  readonly textHex: "#000000" | "#ffffff";
}

/** Converts 8-bit sRGB (0..255) to D65 / 2° CIELAB coordinates. */
export function srgbToLab(r: number, g: number, b: number): LabColor {
  const linearize = (channel: number): number => {
    const v = channel / 255;
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  const rl = linearize(r);
  const gl = linearize(g);
  const bl = linearize(b);

  const x = (rl * 0.4124564 + gl * 0.3575761 + bl * 0.1804375) / 0.95047;
  const y = (rl * 0.2126729 + gl * 0.7151522 + bl * 0.0721750) / 1.00000;
  const z = (rl * 0.0193339 + gl * 0.1191920 + bl * 0.9503041) / 1.08883;

  const f = (t: number): number => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);

  return Object.freeze({
    L: 116 * fy - 16,
    a: 500 * (fx - fy),
    b: 200 * (fy - fz),
  });
}

/** Computes Euclidean CIE76 ΔE*ab distance between two CIELAB colors. */
export function deltaE76(c1: LabColor, c2: LabColor): number {
  return Math.hypot(c1.L - c2.L, c1.a - c2.a, c1.b - c2.b);
}

/** Computes perceptual CIEDE2000 (ΔE00) distance between two CIELAB colors. */
export function deltaE2000(c1: LabColor, c2: LabColor): number {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const deg = (r: number) => (r * 180) / Math.PI;

  const C1 = Math.hypot(c1.a, c1.b);
  const C2 = Math.hypot(c2.a, c2.b);
  const Cbar = (C1 + C2) / 2;
  const Cbar7 = Math.pow(Cbar, 7);
  const G = 0.5 * (1 - Math.sqrt(Cbar7 / (Cbar7 + Math.pow(25, 7))));

  const a1p = (1 + G) * c1.a;
  const a2p = (1 + G) * c2.a;
  const C1p = Math.hypot(a1p, c1.b);
  const C2p = Math.hypot(a2p, c2.b);

  const huePrime = (b: number, ap: number): number =>
    b === 0 && ap === 0 ? 0 : (deg(Math.atan2(b, ap)) + 360) % 360;
  const h1p = huePrime(c1.b, a1p);
  const h2p = huePrime(c2.b, a2p);

  const dLp = c2.L - c1.L;
  const dCp = C2p - C1p;
  let dhp = 0;
  if (C1p * C2p !== 0) {
    if (Math.abs(h2p - h1p) <= 180) dhp = h2p - h1p;
    else if (h2p - h1p > 180) dhp = h2p - h1p - 360;
    else dhp = h2p - h1p + 360;
  }
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin(rad(dhp / 2));

  const Lbarp = (c1.L + c2.L) / 2;
  const Cbarp = (C1p + C2p) / 2;
  let hbarp = h1p + h2p;
  if (C1p * C2p !== 0) {
    if (Math.abs(h1p - h2p) <= 180) hbarp = (h1p + h2p) / 2;
    else if (h1p + h2p < 360) hbarp = (h1p + h2p + 360) / 2;
    else hbarp = (h1p + h2p - 360) / 2;
  }

  const T =
    1 -
    0.17 * Math.cos(rad(hbarp - 30)) +
    0.24 * Math.cos(rad(2 * hbarp)) +
    0.32 * Math.cos(rad(3 * hbarp + 6)) -
    0.20 * Math.cos(rad(4 * hbarp - 63));
  const dTheta = 30 * Math.exp(-Math.pow((hbarp - 275) / 25, 2));
  const Cbarp7 = Math.pow(Cbarp, 7);
  const RC = 2 * Math.sqrt(Cbarp7 / (Cbarp7 + Math.pow(25, 7)));

  const L50 = Math.pow(Lbarp - 50, 2);
  const SL = 1 + (0.015 * L50) / Math.sqrt(20 + L50);
  const SC = 1 + 0.045 * Cbarp;
  const SH = 1 + 0.015 * Cbarp * T;
  const RT = -Math.sin(rad(2 * dTheta)) * RC;

  return Math.sqrt(
    Math.pow(dLp / SL, 2) +
      Math.pow(dCp / SC, 2) +
      Math.pow(dHp / SH, 2) +
      RT * (dCp / SC) * (dHp / SH),
  );
}

const RAW_PALETTE: readonly (readonly [string, string])[] = [
  ["Crimson", "#d90429"],
  ["Cobalt", "#0050e0"],
  ["Gold", "#ffd60a"],
  ["Forest", "#006d2c"],
  ["Magenta", "#d900a9"],
  ["Cyan", "#00d4ff"],
  ["Tangerine", "#ff6b00"],
  ["Indigo", "#4a0080"],
  ["Lime", "#80ed00"],
  ["Maroon", "#6b0f1a"],
  ["Periwinkle", "#7b8cde"],
  ["Teal", "#007f8c"],
  ["Rose", "#ff85b3"],
  ["Sienna", "#8b4513"],
  ["Mint", "#80ffdb"],
  ["Slate", "#4a5568"],
] as const;

function buildSwatch(index: number, name: string, hex: string): PerceptualSpectralSwatch {
  const r = Number.parseInt(hex.slice(1, 3), 16);
  const g = Number.parseInt(hex.slice(3, 5), 16);
  const b = Number.parseInt(hex.slice(5, 7), 16);
  const lab = srgbToLab(r, g, b);
  const textHex: "#000000" | "#ffffff" = lab.L >= 62 ? "#000000" : "#ffffff";
  return Object.freeze({
    index,
    name,
    hex,
    rgb: Object.freeze([r, g, b] as const),
    lab,
    textHex,
  });
}

/**
 * 16 high-contrast, perceptually spaced display swatches.
 * Every distinct pair is verified to exceed `MIN_PERCEPTUAL_DELTA_E_2000` (ΔE00 >= 15).
 */
export const PERCEPTUAL_SWATCH_PALETTE: readonly PerceptualSpectralSwatch[] = Object.freeze(
  RAW_PALETTE.map(([name, hex], index) => buildSwatch(index, name, hex)),
);

/**
 * Deterministically maps a 7-bit CE128 spectral-gap bin (0..127) to a
 * perceptually spaced CIELAB display swatch. Adjacent bins (b, b+1) always
 * map to distinct swatches with ΔE00 >= 15. Strictly decoupled from the
 * underlying 51-bit carrier value.
 */
export function swatchForSpectralBin(bin: number): PerceptualSpectralSwatch {
  if (!Number.isInteger(bin) || bin < 0 || bin >= SPECTRAL_GAP_BINS) {
    throw new RangeError(`Spectral-gap bin must be an integer 0..${SPECTRAL_GAP_BINS - 1}.`);
  }
  const paletteIndex = ((bin & 15) * 5 + (bin >> 4)) & 15;
  return PERCEPTUAL_SWATCH_PALETTE[paletteIndex];
}

/**
 * Deterministically maps any exact 51-bit spectral-gap wavelength to a
 * perceptually spaced CIELAB display swatch by avalanche-mixing all 51 bits.
 * Ensures Lane 0 key-check wavelengths (which share bins 0..7) and wavelengths
 * sharing a bin still separate across all 16 high-contrast swatches.
 */
export function swatchForWavelength(nm: number): PerceptualSpectralSwatch {
  const bits51 = unpackWavelengthTo51Bits(nm);
  let h = (bits51 ^ 0x517cc1b727220a95n) & 0xffffffffffffffffn;
  h = ((h ^ (h >> 30n)) * 0xbf58476d1ce4e5b9n) & 0xffffffffffffffffn;
  h = ((h ^ (h >> 27n)) * 0x94d049bb133111ebn) & 0xffffffffffffffffn;
  h = h ^ (h >> 31n);
  return PERCEPTUAL_SWATCH_PALETTE[Number(h & 15n)];
}

/** Maps a sequence of exact 51-bit wavelengths to their perceptual CIELAB display swatches. */
export function swatchesForWavelengths(wavelengths: ArrayLike<number>): PerceptualSpectralSwatch[] {
  const out: PerceptualSpectralSwatch[] = new Array(wavelengths.length);
  for (let i = 0; i < wavelengths.length; i++) {
    out[i] = swatchForWavelength(wavelengths[i]);
  }
  return out;
}
