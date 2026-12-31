WLS-CORE-MATH/1
// Who is a neighbour of whom, for 16 devices numbered 0..15.
// way: 0 right, 1 left, 2 down, 3 up (the edges wrap round).
field torus(i, way) {
  x := i % 4
  y := floor(i / 4)
  resonate when way == 0 { collapse ((x + 1) % 4) + 4 * y }
  resonate when way == 1 { collapse ((x + 3) % 4) + 4 * y }
  resonate when way == 2 { collapse x + 4 * ((y + 1) % 4) }
  collapse x + 4 * ((y + 3) % 4)
}

// The one decision: may this device be let in?
field admit(signed_by_family, not_expired, not_removed, holds_key) {
  resonate when signed_by_family == false { collapse "refused: pass not signed by this family" }
  resonate when not_expired == false { collapse "refused: pass expired" }
  resonate when not_removed == false { collapse "refused: device removed" }
  resonate when holds_key == false { collapse "refused: device cannot prove it holds the key" }
  collapse "admitted"
}
