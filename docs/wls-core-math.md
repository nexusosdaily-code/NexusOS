# WLS-CORE-MATH/1

`WLS-CORE-MATH/1` is WLS-CORE/1 with the functions the website's spectral
calculations need. It was added, with the founder's approval, so those
calculations could leave Python.

## Header

A program begins with the exact line `WLS-CORE-MATH/1`. No other profile marker
may appear in it.

## What it adds

The WLS-CORE/2 functions, plus:

| Function | Result |
| --- | --- |
| `floor(x)`, `trunc(x)`, `sqrt(x)`, `log2(x)`, `sin(x)`, `cos(x)` | The usual binary64 value. An undefined result (such as `sqrt(-1)`) fails. |
| `round(x, d)` | `x` rounded to `d` decimals from its exact binary value, ties to even. |
| `xor(a, b)` | Bitwise exclusive-or of two whole numbers 0..2147483647. |
| `index_of(text, ch)` | Position of one character, or -1. |
| `upper(text)`, `code_sum(text)` | Upper-case text; sum of character code points. |
| `fixed(x, d)`, `scientific(x, d)`, `grouped(n)`, `hex2(n)` | Number formatting. |

## One different value rule

Any finite number is allowed, including large whole values such as `2.8e23`.
WLS-CORE/1 refuses whole numbers outside the safe-integer range.

## Unchanged

- 2,048 cycles per run, 256-item collections, 64 KB text.
- No network, storage, money or signing. Hashing stays in the server.
- WLS-CORE/1 and WLS-CORE/2 sources are not edited; their programs and proofs
  keep their meaning.
- No build-launch, proof or independent-verifier support. It is a local
  calculation profile only.

## Where it is used

`shared/wls-spectral-programs.ts` holds the programs. The server passes text in
small parts, because collections are limited to 256 items, and adds the parts.

## Comparing with the old answers

Text, whole numbers and rounded figures match exactly. Other decimals match
within one part in 10^12. `sin`, `cos` and `log2` can differ in the last binary
digit between platforms.

## Long requests

Requests that work through every character (character and spectral encoding,
spectral vector, simulate, instruction map and app build) accept up to 100,000
characters. They are worked through in pieces so the server can answer others,
and requests over 20,000 characters take turns. Some other requests have their
own smaller limits (transmit on the website accepts 10,000).

The old protocol checks now run in `server/wnsp-protocol.test.ts`
(`npm run test:protocol`). Answers recorded from the old service are in
`docs/python-replacement/`.
