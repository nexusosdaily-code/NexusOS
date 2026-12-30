# The relay tactics game

R&D thought experiment, 25–26 December 2026. It asks how we could keep a file
findable on a relay network when some relays are spies. It is **defensive only**:
spot, avoid and move, never attack back.

**This is a toy model, not a test of NexusOS.** It does not use our code, site,
users, network or money. Nothing here shows that any of it works on real devices.

## The model

- 5,000 imaginary devices with 51-bit addresses, finding each other in a
  Kademlia-style way.
- Each file is split into 10 pieces; any 6 rebuild it.
- Spies behave normally, note addresses, then surround them with fake identities.
- Scores are how often a file could still be rebuilt. There are only two or three
  starting seeds per game, so small gaps are noise.

## The game so far

| Round | Our move or the spy's | What happened |
|---|---|---|
| 1 | Decoys and trap requests (5% spies) | Traps and shunning caught spies the users dealt with. Real-looking decoys wasted attacks; empty ones were seen through. |
| 2 | New tactics | Separate addresses for each copy helped most among realistic moves. |
| 3 | Spy never forgets | Separate addresses alone fell from 99% to 32% (30% spies). Repair held 70%; moving everything held 92%. |
| 4 | Spy sends junk and false notices | A signed fingerprint per piece was needed. New notices must add to, not replace, old ones. |
| 5 | Spy floods notices | Listen to known people first, one current notice each. |

## Playbook

1. Put each copy at a separate, unrelated address.
2. Have the original sender sign a fingerprint of every piece.
3. Repair what is missing, or move everything, regularly. Repair costs less;
   moving scored higher.
4. Never let one person's notice erase what another told us.
5. Listen to known people first, and keep one current notice from each.

## Simulated, reasoned or assumed

- **Simulated:** rounds 1–4.
- **Arithmetic only:** round 5. It assumes the genuine address still works and
  that we give up after 30 addresses. The script covers random, newest-first,
  expiry, known-first, two traitors and one-notice-each. The "100%" results
  follow from the rules chosen.
- **Assumed, not simulated:** signatures that cannot be forged; names that cannot
  be faked; someone online who can repair.
- **By construction:** no innocent relay could be accused by a trap; replacing
  addresses with false ones loses everything; fakes that cannot choose their
  address stop this attack.
- **Reasoned only:** self-repair by the original sender, expiring two-strike
  shunning, background chatter, trusted-contact fallback.

## Corrections made along the way

- Round 2's 99% for separate addresses was too rosy: the spy forgot between rounds.
- We first expected one fingerprint per file to be enough. It was not, in a model
  that takes the first answer for each piece. It does not rule out a smarter
  reader that tries other answers.
- An early round 4 run let the spy waste attacks on its own false addresses. The
  "keep old and new" games were re-run with that fixed.

## Not tested

Real networks, devices going offline during rounds 2–5, privacy of who knows
whom, traffic and battery cost on phones, payments.

## Open questions

- How does a newcomer with no contacts get started? (The suggested next game.)
- What if our known helpers are knocked offline, or one of their keys is stolen?
- What if a spy patiently earns a place on the trust list?
- Does a trust list reveal who we know?

## Running it again

Needs Node and Python. `sh run-all.sh` re-runs every round and rewrites
`results/`. The first resilience runs that came before the game (offline devices,
cheats, tunnels) were not saved and are not included.

| File | Round |
|---|---|
| `round1.cjs` | 1 |
| `round2a.cjs`, `round2b.cjs` | 2 (5% spies; 15% and 30%) |
| `round3.cjs` | 3 |
| `round4.cjs` | 4 |
| `round5-flood.py` | 5 |

The code was rebuilt from the working session after temporary storage was
cleared, then re-run.
