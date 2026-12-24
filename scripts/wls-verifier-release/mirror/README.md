# WLS Verifier mirror kit

Anyone can host a mirror of the WLS Verifier. No website, including wls-verify.live, is the trust anchor. The trust anchor is the reviewed release archive. Its SHA-256 is pinned in `RELEASE_SHA256`, and anyone can reproduce it from the public source.

## Contents

- `release.tar`: the reviewed archive. Its SHA-256 must equal `RELEASE_SHA256`.
- `site/`: the archive's `site/` directory, unpacked. `bash check-site.sh` confirms that it is byte-identical to the archive.
- `.replit`: a Replit **Static** deployment that publishes only `site/`. It adds the same response headers as the archive's packaged Caddyfile. There is no server process.
- `replit-caddy.toml`: an alternative `.replit` that runs `start.sh` (Caddy) as a Replit Reserved VM deployment. It keeps offline preparation working, but on Replit Autoscale the hosting layer adds a `GAESA` cookie to every response, which fails `check.mjs`.
- `start.sh`: serves the archive with its own packaged Caddyfile (Caddy 2), and refuses to start if the hash differs.

## Host a mirror on Replit

1. Create a new, empty project. Upload everything in this kit to its top level, including the hidden `.replit` file.
2. Publish it as a **Static** deployment. The public directory is `site`, as set in `.replit`.
3. Connect your domain under Tools → Domains.
4. From a source checkout, check the live mirror:
   `node scripts/wls-verifier-release/check.mjs <unpacked-archive> https://<your-mirror> https://wnsp.io`
   `node_modules/.bin/tsx scripts/wls-verifier-release/check-live-offline.ts https://<your-mirror>`. This prepares offline in a fresh browser and verifies a sample proof while disconnected.
   The packaged Caddyfile sends the Content-Security-Policy only with the page, which offline preparation needs. Replit Static publishing could only apply it to every file (`/*`). That passes `check.mjs`, but `offline-sw.js` then gets `connect-src 'none'`, so a fresh browser cannot prepare offline: checks run offline only while the page stays open. For full offline reload without a host cookie, run `start.sh` on a non-Replit server.

## Host a mirror elsewhere

Rebuild the archive yourself rather than trusting a copy someone sent you. Use Linux x86-64, Node 22.23.4 and pnpm 10.26.1, and run `node scripts/wls-verifier-release/build.mjs <revision> release.tar`. Then run `PORT=8080 bash start.sh` behind HTTPS, and check the mirror with `check.mjs` as above.

## Disclosure

State publicly who operates your mirror. A mirror run from the NexusOS founder's account must say so, and must not be described as independent. Visitors should treat any mirror as a convenience: check it with `check.mjs`, or use a mirror they trust. Once the app is prepared offline, proof checks run locally.
