/**
 * The spectral calculations, written in WavelengthScript (WLS-CORE-MATH/1).
 * These replace the calculations of the retired Python service. Each field call
 * has its own 2,048-cycle budget, so long text is processed in pieces.
 * Arithmetic is written in the same order as the original so results match.
 */

/** Physics constants shared by the programs below. */
const CONSTANTS = `h := 6.62607015e-34
c := 299792458
ev := 1.602176634e-19`;

const program = (body: string) => `WLS-CORE-MATH/1\n${CONSTANTS}\n${body}\n`;

/** Characters, wavelengths and wave frames. */
export const ENCODING_PROGRAM = program(`
// WNSP-CE: one symbol to its ordinal token.
field token(symbol) {
  ordinal := code_sum(symbol) % 256
  collapse { ordinal: ordinal, normalised: ordinal / 255 }
}

// One row of the WASCII table: consecutive wavelengths along a text.
field row(text, ch, start, step) {
  i := index_of(text, ch)
  resonate when i < 0 { collapse 0 }
  collapse start + i * step
}

// WASCII canonical wavelength of a character, or 0 when the table has none.
field table_nm(ch) {
  resonate when char_count(ch) != 1 { collapse 0 }
  nm := row("ABCDEFGHIJKLMNOPQRSTUVWXYZ", ch, 380, 6)
  resonate when nm > 0 { collapse nm }
  nm := row("abcdefghijklmnopqrstuvwxyz", ch, 383, 6)
  resonate when nm > 0 { collapse nm }
  nm := row("0123456789", ch, 536, 6)
  resonate when nm > 0 { collapse nm }
  nm := row(" .,!?-_+=*/\\\\|@#$%&()[]{}<>:;", ch, 596, 6)
  resonate when nm > 0 { collapse nm }
  nm := row("αβγδεζηθικλμνξπρστυφχψω", ch, 760, 3)
  resonate when nm > 0 { collapse nm }
  nm := row("ΓΔΘΛΞΠΣΦΨΩ", ch, 830, 3)
  resonate when nm > 0 { collapse nm }
  nm := row("∫∂∇√∞≈≠≤≥±", ch, 350, 3)
  resonate when nm > 0 { collapse nm }
  nm := row("∓×÷∑∏∆", ch, 379, 3)
  resonate when nm > 0 { collapse nm }
  nm := row("ℏÅ°′″∝∈∉∅∪∩⊂⊃∀∃", ch, 860, 3)
  resonate when nm > 0 { collapse nm }
  nm := row("₀₁₂₃₄₅₆₇₈₉", ch, 905, 3)
  resonate when nm > 0 { collapse nm }
  nm := row("⁰¹²³⁴⁵⁶⁷⁸⁹", ch, 938, 3)
  resonate when nm > 0 { collapse nm }
  nm := row("→←↑↓↔⇒⇐⇔∧∨¬⊕⊗⊙⊥∥∠", ch, 970, 3)
  resonate when nm > 0 { collapse nm }
  nm := row("⟨⟩", ch, 1030, 3)
  resonate when nm > 0 { collapse nm }
  nm := row("\\u201c\\u201d\\u2018\\u2019\`^~", ch, 762, 3)
  resonate when nm > 0 { collapse nm }
  nm := row("\\n\\t", ch, 598, 2)
  collapse nm
}

// Ordinal fallback across the visible spectrum.
field fallback_nm(number) {
  collapse 380 + ((number % 256) / 255) * (780 - 380)
}

field wascii(ch) {
  nm := table_nm(ch)
  resonate when nm > 0 { collapse { nm: nm, defined: true } }
  number := 32
  resonate when ch != "" { number := code(ch) }
  collapse { nm: fallback_nm(number), defined: false }
}

// Frequency, energy and Λ mass of a wavelength.
field wave(nm) {
  f := c / (nm * 1e-9)
  e := h * f
  collapse { f: f, e: e, m: e / (c * c) }
}

field energy_of(f) {
  e := h * f
  collapse { e: e, m: e / (c * c) }
}

field checksum(symbol, nm) {
  number := 32
  resonate when symbol != "" { number := code(symbol) }
  collapse xor(number, round(nm, 0)) % 256
}

field intensity_level(intensity) {
  level := floor(intensity / 4)
  resonate when level > 7 { level := 7 }
  resonate when level < 0 { level := 0 }
  collapse level
}

// Two characters packed into one dual-wavelength frame.
field pair(first, second) {
  a := wascii(first)
  b := wascii(second)
  p := wave(a.nm)
  q := wave(b.nm)
  collapse {
    wl1: a.nm, wl2: b.nm, f1: p.f, f2: q.f,
    energy: (p.e + q.e) / 2, mass: (p.m + q.m) / 2,
    d1: a.defined, d2: b.defined
  }
}

// Running totals over a piece of at most 128 values.
field add(total, values) {
  propagate over values { total := total + item }
  collapse total
}

field add_squares(total, values, mean) {
  propagate over values {
    d := item - mean
    total := total + d * d
  }
  collapse total
}

field coherence(total, squares, count) {
  resonate when count == 0 { collapse 0 }
  mean := total / count
  resonate when mean == 0 { collapse 0 }
  gamma := 1 - sqrt(squares / count) / mean
  resonate when gamma > 1 { gamma := 1 }
  resonate when gamma < 0 { gamma := 0 }
  collapse gamma
}

field envelope(tokens, frames, rsym) {
  per := 0
  resonate when frames > 0 { per := tokens / frames }
  denominator := 51200 * rsym
  floor_denominator := denominator
  resonate when floor_denominator < 1 { floor_denominator := 1 }
  cycles := -floor(-(tokens / floor_denominator))
  resonate when cycles < 1 { cycles := 1 }
  collapse { per: per, efficiency: fixed(per, 1), d_wnsp: denominator, cycles: cycles }
}

// Spectral vector: the table, then the upper-case form, then the ordinal map.
field vector_nm(ch) {
  nm := table_nm(ch)
  resonate when nm > 0 { collapse nm }
  nm := table_nm(upper(ch))
  resonate when nm > 0 { collapse nm }
  number := code(ch)
  resonate when number < 256 { collapse fallback_nm(number) }
  collapse 0
}

// Legacy character bridge from a token to the visible spectrum.
field bridge_nm(normalised) { collapse 380 + (normalised * (780 - 380)) }

field ratio(top, bottom) {
  resonate when bottom == 0 { collapse 0 }
  collapse top / bottom
}
`);

/** Wave density spectral vector (WASCII v2.0). */
export const VECTOR_PROGRAM = program(`
field band_name(nm) {
  resonate when nm < 380 { collapse "UV" }
  resonate when nm < 450 { collapse "VIOLET" }
  resonate when nm < 495 { collapse "BLUE" }
  resonate when nm < 520 { collapse "CYAN" }
  resonate when nm < 565 { collapse "GREEN" }
  resonate when nm < 590 { collapse "YELLOW" }
  resonate when nm < 625 { collapse "ORANGE" }
  resonate when nm < 780 { collapse "RED" }
  collapse "NIR"
}

field slot(nm) {
  w := floor((nm - 380) / 4) + 1
  resonate when w > 100 { w := 100 }
  resonate when w < 1 { w := 1 }
  collapse w
}

field state(nm) {
  f := c / (nm * 1e-9)
  lm := (h * f) / (c * c)
  e := h * f
  w := null
  resonate when nm >= 380 && nm < 780 { w := slot(nm) }
  collapse {
    wavelength_nm: round(nm, 2), frequency_thz: round(f / 1e12, 4),
    energy_joules: round(e, 38), lambda_mass_kg: round(lm, 44),
    band: band_name(nm), wdm_channel: w, key: round(nm, 1), nm: nm
  }
}

field entropy_step(entropy, count, total) {
  p := count / total
  collapse entropy - p * log2(p)
}

field entropy_final(entropy) {
  collapse round(entropy / log2(100), 4)
}

field centre(total, count) { collapse total / count }
field spread(squares, count) { collapse round(sqrt(squares / count), 4) }
field dominant(w) { collapse round(380 + (w - 1) * 4 + 2, 1) }
field dominant_name(nm) {
  resonate when nm == 0 { collapse "NONE" }
  resonate when nm < 450 { collapse "VIOLET" }
  resonate when nm < 495 { collapse "BLUE" }
  resonate when nm < 520 { collapse "CYAN" }
  resonate when nm < 565 { collapse "GREEN" }
  resonate when nm < 590 { collapse "YELLOW" }
  resonate when nm < 625 { collapse "ORANGE" }
  collapse "RED"
}
field rounded(value, places) { collapse round(value, places) }
`);

/** Density equation, channel physics, sectors and colours. */
export const DENSITY_PROGRAM = program(`
field clamp(value, low, high) {
  resonate when value > high { value := high }
  resonate when value < low { value := low }
  collapse value
}

field reference_band(nm) {
  resonate when nm < 380 { collapse "UV" }
  resonate when nm < 450 { collapse "VIOLET" }
  resonate when nm < 495 { collapse "BLUE" }
  resonate when nm < 520 { collapse "CYAN" }
  resonate when nm < 565 { collapse "GREEN" }
  resonate when nm < 590 { collapse "YELLOW" }
  resonate when nm < 625 { collapse "ORANGE" }
  resonate when nm < 780 { collapse "RED" }
  collapse "NIR"
}

field density(wdm, oam, pol, dir, rsym, m, nm) {
  channels := wdm * oam * pol * dir
  raw := channels * rsym * m
  metres := nm * 1e-9
  f := c / metres
  e := h * f
  collapse {
    channels: channels, d_raw: trunc(raw), d_energy: round(raw * metres / (h * c), 2),
    band: reference_band(nm), thz: round(f / 1e12, 4), ev: round(e / ev, 4),
    energy: e, mass: e / (c * c),
    note: "dim(H) = " + fixed(wdm, 0) + " × " + fixed(oam, 0) + " × " + fixed(pol, 0) + " × " + fixed(dir, 0) + " = " + grouped(channels)
  }
}

field phase(wdm, oam, pol, rsym, m) {
  collapse { channels: wdm * oam * pol, symbols: trunc(wdm * oam * pol * rsym * m) }
}

field channel_density(band) {
  band := clamp(band, 1, 256)
  nm := 380 + (band - 1) * 4 + 2
  metres := nm * 1e-9
  f := c / metres
  e := h * f
  sub := 50 * 2
  d := sub * 2 * 1
  collapse {
    wdm_band: band, wavelength_nm: round(nm, 2), frequency_thz: round(f / 1e12, 4),
    energy_ev: round(e / ev, 4), lambda_mass_kg: e / (c * c), sub_channels: sub,
    d_channel: trunc(d), d_energy_per_joule: round(d * metres / (h * c), 2)
  }
}

// Density band for a wavelength in nanometres.
field band_of(nm) {
  resonate when nm >= 380 && nm < 780 {
    collapse clamp(trunc((nm - 380) / 4) + 1, 1, 256)
  }
  collapse 1
}

field sector(wdm, oam, pol) {
  nm := 380 + (wdm / (256 - 1)) * (780 - 380)
  hz := 2.998e8 / (nm * 1e-9)
  e := 6.626e-34 * hz
  collapse {
    channel_index: wdm * 50 * 2 + oam * 2 + pol, nm: round(nm, 2),
    frequency_hz: round(hz, 2), energy_J: e, lambda_mass_kg: e / (2.998e8 * 2.998e8)
  }
}

field byte(value, factor) {
  v := value * factor * 255
  resonate when v > 255 { v := 255 }
  collapse hex2(trunc(v))
}

field colour(nm) {
  nm := clamp(nm, 380, 780)
  r := 1
  g := 0
  b := 0
  resonate when nm < 440 { r := (440 - nm) / 60 
    g := 0
    b := 1 }
  resonate when nm >= 440 && nm < 490 { r := 0
    g := (nm - 440) / 50
    b := 1 }
  resonate when nm >= 490 && nm < 510 { r := 0
    g := 1
    b := (510 - nm) / 20 }
  resonate when nm >= 510 && nm < 580 { r := (nm - 510) / 70
    g := 1
    b := 0 }
  resonate when nm >= 580 && nm < 645 { r := 1
    g := (645 - nm) / 65
    b := 0 }
  factor := 1
  resonate when nm < 420 { factor := 0.3 + 0.7 * (nm - 380) / 40 }
  resonate when nm > 700 { factor := 0.3 + 0.7 * (780 - nm) / 80 }
  collapse "#" + byte(r, factor) + byte(g, factor) + byte(b, factor)
}

field capacity(total) { collapse { bits: total * 4, tbps: total * 4 * 100 / 1000 } }
field midpoint(a, b) { collapse (a + b) / 2 }
field difference(a, b) { collapse a - b }
field rounded(value, places) { collapse round(value, places) }
`);

/** Channel addresses, authority rules, watchdog health and instruments. */
export const KERNEL_PROGRAM = program(`
field channel_physics(wdm) {
  nm := 380 + (wdm / 255) * (780 - 380)
  f := c / (nm * 1e-9)
  collapse { nm: round(nm, 2), hz: round(f, 2) }
}

field rank_for_wdm(wdm) {
  resonate when wdm >= 0 && wdm <= 63 { collapse 0 }
  resonate when wdm >= 64 && wdm <= 127 { collapse 1 }
  resonate when wdm >= 128 && wdm <= 191 { collapse 2 }
  collapse 3
}

field rank(agent, wdm) {
  resonate when agent == "os_kernel" || agent == "bus_router" { collapse 0 }
  resonate when agent == "scheduler_daemon" || agent == "watchdog_daemon" || agent == "auth_gateway" { collapse 1 }
  collapse rank_for_wdm(wdm)
}

field band_name(rank) {
  resonate when rank == 0 { collapse "SYSTEM" }
  resonate when rank == 1 { collapse "KERNEL" }
  resonate when rank == 2 { collapse "USER" }
  collapse "GUEST"
}

// A sender may write only to equal or lower authority.
field permitted(source, target) { collapse source <= target }

field health(idle, ttl, reclaim, exempt) {
  resonate when exempt { collapse "EXEMPT" }
  resonate when idle > reclaim { collapse "PENDING_RECLAIM" }
  resonate when idle > ttl { collapse "DEGRADED" }
  collapse "HEALTHY"
}

field utilisation(used, capacity) { collapse round(used / capacity * 100, 6) }
field elapsed(now, then, places) { collapse round(now - then, places) }

// A channel number is ((wdm * 50 + oam) * 2 + pol) * 2 + direction.
field coordinates(index) {
  dir := index % 2
  step := floor(index / 2)
  pol := step % 2
  rest := floor(step / 2)
  collapse { wdm_i: floor(rest / 50), oam_j: rest % 50, pol_k: pol, dir_d: dir }
}

field occupancy(wl) {
  collapse trunc((wl - 380) / (780 - 380) * (256 - 1))
}

field channel_index(wdm, oam, pol) {
  resonate when wdm > 255 { wdm := 255 }
  resonate when wdm < 0 { wdm := 0 }
  collapse wdm * 50 * 2 + oam * 2 + pol
}

// Simulated spectrometer: drifts gently around the sodium D-line.
field spectrometer(t) {
  drift := 1.5 * sin(t / 30)
  part := (t * 1234567) % 1000
  resonate when part < 0 { part := part + 1000 }
  noise := (part / 1000 - 0.5) * 1
  collapse round(589 + drift + noise, 2)
}
`);

/** Instantaneous oscillation of one channel. */
export const OSCILLATION_PROGRAM = program(`
pi := 3.141592653589793

field from_wavelength(value) {
  nm := value
  resonate when nm > 780 { nm := 780 }
  resonate when nm < 380 { nm := 380 }
  collapse { nm: nm, wdm: round((nm - 380) / (780 - 380) * (256 - 1), 0) }
}

field from_channel(value) {
  wdm := trunc(value)
  resonate when wdm > 255 { wdm := 255 }
  resonate when wdm < 0 { wdm := 0 }
  collapse { nm: 380 + wdm * (780 - 380) / (256 - 1), wdm: wdm }
}

field state(nm, t) {
  f := c / (nm * 1e-9)
  period := 1 / f
  e := h * f
  mass := e / (c * c)
  phase := (f * (t * 1e-3)) % 1
  resonate when phase < 0 { phase := phase + 1 }
  angle := phase * 2 * pi
  amplitude := cos(angle)
  note := "Step1: λ=" + fixed(nm, 4) + "nm → f=c/λ=" + scientific(f, 6) + "Hz | "
  note := note + "Step2: E=h·f=" + scientific(e, 6) + "J=" + fixed(e / ev, 6) + "eV | "
  note := note + "Step3: Λ=E/c²=" + scientific(mass, 6) + "kg | "
  note := note + "Step4: φ=(f·t)mod1=" + fixed(phase, 9) + " → ψ=cos(φ·2π)=" + fixed(amplitude, 6) + " | "
  note := note + "Ref: f₀=555THz, λ_mass=h·f₀/c²=" + scientific(h * 555e12 / (c * c), 3) + "kg"
  collapse {
    nm: round(nm, 4), frequency: f, period: period, energy: e, mass: mass,
    angle: angle, phase_rad: round(angle, 6), amplitude: round(amplitude, 6), note: note
  }
}

field sample(angle, i) {
  collapse round(cos(angle + (i / 128) * 2 * pi), 6)
}

field milliseconds(seconds) { collapse seconds * 1000 }
`);
