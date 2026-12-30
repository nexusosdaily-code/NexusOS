# Correction: what "orthogonality" meant in our Q51 lane records (2026-12-29, Perth)

Earlier records in this folder used "orthogonality" loosely. By itself, the lane design proves **neither mathematical orthogonality in any strong sense nor cryptographic security**.

- Each lane has its own range of wavelength values and the ranges do not overlap. That follows from how the code is built, is true of any non-overlapping labels, and concerns numbers in software, not light.
- Changing the label moves a value to another lane. The hardening detects this with a public pattern and a fingerprint check: error and mix-up detection.
- There is no secret key. Anyone following the public method is accepted. It does not hide content or prove who sent it.
- Tests are evidence for the cases tried, not a proof.

Accurate wording: *"Each feature's data is labelled and checked by lane, so accidental mix-ups and simple relabelling are caught. It is not encryption or proof of origin."*

This applies to the 2026-12-29 Q51 lane records (file-sharing audit, other-features audit, hardening and wrapper trials, and the lane build).
