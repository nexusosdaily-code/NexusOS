# Device passes and file sharing: rehearsal

Where these results came from: the test machine (project workspace), 1 January 2027, Node 22.23.4. Not the live website. Nothing here is connected to the site or its sign-in, and no audit was run.

Run: `node --import tsx research/device-pass-rehearsal/rehearsal.ts`

`rules.wls` (WavelengthScript) holds the torus layout and the admit/refuse decision. `rehearsal.ts` does the signatures (ECDSA P-256 from the platform), hashing and the simulation.

The first attempt stopped before any result: the rules used a list written with square brackets, which this WavelengthScript profile does not accept.

## Limits

- The procedure has not been independently reviewed and is not ready for use.
- No camera or QR step, no network, no real phones. Messages are not encrypted and the hello is not tied to a connection.
- A removal list is assumed to have reached the device doing the check.
- The simulation is idealised: senders know which pieces others hold, and the tree and chain are repaired 10 rounds after a failure as if something told them who had gone. Each device sends at most one piece per round.
- Passes and sharing are tested separately.

## Output

```
Device passes
Pairing words shown on both screens: harbour, stone, copper
  phone added by tablet                          admitted
  laptop added by phone                          admitted
  stranger with no pass                          refused: pass not signed by this family
  stranger with a pass from their own device     refused: pass not signed by this family
  copied pass, stranger's device                 refused: device cannot prove it holds the key
  phone's pass edited onto stranger              refused: pass not signed by this family
  expiry date edited                             refused: pass not signed by this family
  expired pass                                   refused: pass expired
  removed phone                                  refused: device removed
  device added by the removed phone              refused: device removed

all stay (median of 25 runs; 160 pieces)
  layout        finished   rounds   first device sends (pieces)
  one sender    25/25      2400     2400
  simple tree   25/25      324      320
  relay chain   25/25      174      160
  torus         25/25      166      165
  random mesh   25/25      166      165

2 leave (median of 25 runs; 160 pieces)
  layout        finished   rounds   first device sends (pieces)
  one sender    25/25      2085     2085
  simple tree   25/25      466      320
  relay chain   25/25      184      160
  torus         25/25      167      165
  random mesh   25/25      170      168

5 leave (median of 25 runs; 160 pieces)
  layout        finished   rounds   first device sends (pieces)
  one sender    25/25      1613     1613
  simple tree   25/25      471      320
  relay chain   25/25      184      160
  torus         23/25      190      173
  random mesh   24/25      228      207

1 alters pieces (median of 25 runs; 160 pieces)
  layout        finished   rounds   first device sends (pieces)
  one sender    25/25      2400     2400
  simple tree   25/25      484      320
  relay chain   25/25      332      160
  torus         25/25      178      176
  random mesh   25/25      169      168
```
