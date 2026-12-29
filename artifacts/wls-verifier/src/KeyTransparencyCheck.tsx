import { useState, type ChangeEvent } from 'react';
import {
  decodeKeyCheckFromSpectralGap,
  encodeKeyCheckToSpectralGap,
  type SpectralGapKeyCheck,
} from '../../../shared/wls-spectral-gap';
import { swatchForWavelength } from '../../../shared/wls-spectral-swatches';
import {
  buildSyntheticKeyTransparencyBundle,
  verifyKeyTransparencyBundle,
  type KeyTransparencyBundle,
  type KeyTransparencyVerificationResult,
} from '../../../shared/wls-key-transparency';

const SAMPLE_KEM_KEY_ID = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

function parseWavelengthList(raw: string): number[] | null {
  const parts = raw
    .trim()
    .split(/[\s,;]+/)
    .map((s) => s.replace(/nm$/i, '').trim())
    .filter(Boolean);
  if (parts.length !== 6) return null;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isFinite(n))) return null;
  return nums;
}

export function KeyTransparencyCheck() {
  // Part A: Offline 6-Wavelength Spectral Key Check (WLS_SPECTRAL_GAP/1)
  const [hexInput, setHexInput] = useState(SAMPLE_KEM_KEY_ID);
  const [peerWavelengthInput, setPeerWavelengthInput] = useState('');
  const [encoded, setEncoded] = useState<SpectralGapKeyCheck | null>(() =>
    encodeKeyCheckToSpectralGap(SAMPLE_KEM_KEY_ID),
  );
  const [encodeError, setEncodeError] = useState<string | null>(null);
  const [peerVerdict, setPeerVerdict] = useState<{
    tone: 'ok' | 'bad' | 'idle';
    message: string;
    decodedHex?: string;
  }>({ tone: 'idle', message: 'Paste 6 wavelengths from a peer to verify bit-exact match offline.' });

  // Part B: Append-Only Merkle Key Transparency Log Audit (WLS_KEY_TRANSPARENCY/1)
  const [bundleJson, setBundleJson] = useState('');
  const [bundleVerdict, setBundleVerdict] = useState<KeyTransparencyVerificationResult | null>(null);
  const [bundleMeta, setBundleMeta] = useState<{
    accountAddress: string;
    sequence: number;
    treeSize: number;
    previousSize?: number;
    synthetic?: boolean;
  } | null>(null);
  const [bundleError, setBundleError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleHexChange = (next: string) => {
    setHexInput(next);
    const cleaned = next.trim().toLowerCase();
    if (!cleaned) {
      setEncoded(null);
      setEncodeError(null);
      return;
    }
    try {
      const check = encodeKeyCheckToSpectralGap(cleaned);
      setEncoded(check);
      setEncodeError(null);
    } catch (err) {
      setEncoded(null);
      setEncodeError(err instanceof Error ? err.message : String(err));
    }
  };

  const verifyPeerWavelengths = () => {
    const nums = parseWavelengthList(peerWavelengthInput);
    if (!nums) {
      setPeerVerdict({
        tone: 'bad',
        message: 'Expected exactly 6 finite wavelength numbers separated by spaces, commas, or newlines.',
      });
      return;
    }
    try {
      const decoded = decodeKeyCheckFromSpectralGap(nums);
      const expected = hexInput.trim().toLowerCase();
      if (encoded && decoded === expected) {
        setPeerVerdict({
          tone: 'ok',
          decodedHex: decoded,
          message: 'Exact 256-bit match: all 6 spectral-gap wavelengths decode bit-for-bit to this SHA-256 key ID.',
        });
      } else if (encoded) {
        setPeerVerdict({
          tone: 'bad',
          decodedHex: decoded,
          message: 'Key mismatch: the 6 wavelengths decoded cleanly, but they belong to a different SHA-256 key ID.',
        });
      } else {
        setPeerVerdict({
          tone: 'ok',
          decodedHex: decoded,
          message: 'Decoded 6 exact wavelengths cleanly to a 256-bit SHA-256 key ID.',
        });
      }
    } catch (err) {
      setPeerVerdict({
        tone: 'bad',
        message: `Fail-closed rejection: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  };

  const runBundleVerify = async (rawText: string) => {
    setBusy(true);
    setBundleError(null);
    setBundleVerdict(null);
    setBundleMeta(null);
    try {
      const parsed = JSON.parse(rawText) as KeyTransparencyBundle;
      const result = await verifyKeyTransparencyBundle(parsed);
      setBundleVerdict(result);
      if (parsed && typeof parsed === 'object' && parsed.entry && parsed.currentHead) {
        setBundleMeta({
          accountAddress: String(parsed.entry.accountAddress ?? ''),
          sequence: Number(parsed.entry.sequence ?? -1),
          treeSize: Number(parsed.currentHead.treeSize ?? 0),
          previousSize: parsed.previousHead?.treeSize,
          synthetic: Boolean(parsed.synthetic),
        });
      }
    } catch (err) {
      setBundleError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const loadSample = async (tamperHistory: boolean) => {
    setBusy(true);
    setBundleError(null);
    try {
      const sample = await buildSyntheticKeyTransparencyBundle({ tamperHistory });
      const text = JSON.stringify(sample, null, 2);
      setBundleJson(text);
      await runBundleVerify(text);
    } catch (err) {
      setBundleError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  const onFilePick = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const text = await f.text();
    setBundleJson(text);
    await runBundleVerify(text);
  };

  return (
    <section
      className="mt-5 border border-card-border bg-card p-4 sm:p-5"
      data-testid="section-key-transparency"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-mono text-xs uppercase tracking-widest text-muted-foreground">
          Key check &amp; append-only transparency · Offline
        </h2>
        <span className="inline-flex items-center border border-input px-2 py-0.5 font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
          Zero network · WLS_SPECTRAL_GAP/1 + RFC 6962
        </span>
      </div>

      <p className="mt-2 text-sm text-muted-foreground">
        Verify a 64-character SHA-256 public-key fingerprint (<code>kemKeyId</code>) against its 6 exact{' '}
        <code>WLS_SPECTRAL_GAP/1</code> wavelengths and CIEDE2000 swatches, or audit an append-only Merkle Key
        Transparency bundle completely offline in this browser.
      </p>

      {/* Part A: Offline 6-Wavelength Spectral Key Check */}
      <div className="mt-4 border-t border-border pt-4">
        <div className="font-serif text-base">A. Offline 6-wavelength SHA-256 key check</div>
        <label className="mt-2 block font-mono text-xs text-muted-foreground" htmlFor="kt-hex-input">
          SHA-256 key fingerprint (64 hex chars)
        </label>
        <input
          id="kt-hex-input"
          data-testid="input-kt-hex"
          type="text"
          value={hexInput}
          onChange={(e) => handleHexChange(e.target.value)}
          placeholder="64-character lowercase hex SHA-256 kemKeyId"
          className="mt-1 w-full border border-input bg-background px-3 py-2 font-mono text-xs"
        />
        {encodeError && (
          <p className="mt-2 font-mono text-xs text-destructive" data-testid="text-kt-encode-error">
            {encodeError}
          </p>
        )}

        {encoded && (
          <div className="mt-3" data-testid="grid-kt-swatches">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {encoded.wavelengths.map((nm, idx) => {
                const swatch = swatchForWavelength(nm);
                return (
                  <div
                    key={idx}
                    className="border border-border p-2 font-mono text-[11px]"
                    style={{ backgroundColor: swatch.hex, color: swatch.textHex }}
                  >
                    <div className="font-bold">
                      #{idx + 1} · {swatch.name}
                    </div>
                    <div className="break-all opacity-90">{nm.toFixed(6)} nm</div>
                  </div>
                );
              })}
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                data-testid="button-kt-copy-wavelengths"
                onClick={() => setPeerWavelengthInput(encoded.wavelengths.map((w) => String(w)).join(', '))}
                className="min-h-10 border border-input bg-card px-3 text-xs font-medium hover:border-foreground"
              >
                Copy exact 6 wavelengths into peer verifier below
              </button>
            </div>
          </div>
        )}

        <label className="mt-3 block font-mono text-xs text-muted-foreground" htmlFor="kt-peer-wavelengths">
          Compare 6 peer wavelengths (comma or space separated)
        </label>
        <textarea
          id="kt-peer-wavelengths"
          data-testid="input-kt-peer-wavelengths"
          rows={2}
          value={peerWavelengthInput}
          onChange={(e) => setPeerWavelengthInput(e.target.value)}
          placeholder="Paste 6 exact wavelengths from a peer to verify bit-for-bit..."
          className="mt-1 w-full border border-input bg-background px-3 py-2 font-mono text-xs"
        />
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <button
            type="button"
            data-testid="button-kt-verify-wavelengths"
            onClick={verifyPeerWavelengths}
            className="min-h-10 border border-primary bg-primary px-4 text-xs font-medium text-primary-foreground hover:bg-primary/90"
          >
            Verify 6 wavelengths offline
          </button>
          <span
            data-testid="text-kt-peer-verdict"
            className={`font-mono text-xs ${
              peerVerdict.tone === 'ok'
                ? 'text-emerald-700 dark:text-emerald-400'
                : peerVerdict.tone === 'bad'
                  ? 'text-destructive'
                  : 'text-muted-foreground'
            }`}
          >
            {peerVerdict.message}
          </span>
        </div>
      </div>

      {/* Part B: Append-Only Merkle Key Transparency Log Audit */}
      <div className="mt-5 border-t border-border pt-4">
        <div className="font-serif text-base">B. Append-only Merkle Key Transparency bundle audit</div>
        <p className="mt-1 text-xs text-muted-foreground">
          Checks RFC 6962 inclusion proof, exact 6-wavelength binding, and append-only consistency between an earlier
          Tree Head and a newer Tree Head (catching silent historical key swaps).
        </p>

        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            data-testid="button-kt-sample-honest"
            disabled={busy}
            onClick={() => loadSample(false)}
            className="min-h-10 border border-primary bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-40"
          >
            Verify honest synthetic log (3 → 5)
          </button>
          <button
            type="button"
            data-testid="button-kt-sample-tampered"
            disabled={busy}
            onClick={() => loadSample(true)}
            className="min-h-10 border border-input bg-card px-3 text-xs font-medium hover:border-foreground disabled:opacity-40"
          >
            Simulate tampered history (must fail)
          </button>
          <label className="inline-flex min-h-10 cursor-pointer items-center border border-input bg-card px-3 text-xs font-medium hover:border-foreground">
            Open .json bundle
            <input type="file" accept=".json,application/json" onChange={onFilePick} className="sr-only" />
          </label>
        </div>

        <textarea
          data-testid="input-kt-bundle-json"
          rows={4}
          value={bundleJson}
          onChange={(e) => setBundleJson(e.target.value)}
          placeholder="Or paste a WLS_KEY_TRANSPARENCY_BUNDLE/1 JSON bundle here..."
          className="mt-3 w-full border border-input bg-background px-3 py-2 font-mono text-xs"
        />
        <div className="mt-2">
          <button
            type="button"
            data-testid="button-kt-verify-bundle"
            disabled={busy || !bundleJson.trim()}
            onClick={() => runBundleVerify(bundleJson)}
            className="min-h-10 border border-input bg-card px-4 text-xs font-medium hover:border-foreground disabled:opacity-40"
          >
            Verify pasted bundle
          </button>
        </div>

        {bundleError && (
          <p className="mt-2 font-mono text-xs text-destructive" data-testid="text-kt-bundle-error">
            {bundleError}
          </p>
        )}

        {bundleVerdict && (
          <div className="mt-3 border border-border bg-background p-3 font-mono text-xs" data-testid="panel-kt-result">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold">
                Overall verdict:{' '}
                <span className={bundleVerdict.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-destructive'}>
                  {bundleVerdict.ok ? 'VERIFIED (APPEND-ONLY & INCLUDED)' : 'REJECTED (FAIL-CLOSED)'}
                </span>
              </span>
              {bundleMeta?.synthetic && (
                <span className="border border-accent px-2 py-0.5 text-[10px] uppercase">Synthetic sample</span>
              )}
            </div>
            <ul className="mt-2 space-y-1">
              <li>
                6-wavelength spectral key check:{' '}
                <strong>{bundleVerdict.spectralKeyCheckOk ? 'PASS' : 'FAIL'}</strong>
              </li>
              <li>
                RFC 6962 Merkle inclusion proof: <strong>{bundleVerdict.inclusionOk ? 'PASS' : 'FAIL'}</strong>
              </li>
              <li>
                Append-only consistency proof:{' '}
                <strong>
                  {bundleVerdict.consistencyOk === null
                    ? 'NOT PROVIDED'
                    : bundleVerdict.consistencyOk
                      ? 'PASS (no historical key rewritten)'
                      : 'FAIL (history rewrite / split-view detected)'}
                </strong>
              </li>
              {bundleMeta && (
                <li className="text-muted-foreground">
                  Account: {bundleMeta.accountAddress} · seq #{bundleMeta.sequence} · tree size{' '}
                  {bundleMeta.previousSize ? `${bundleMeta.previousSize} → ` : ''}
                  {bundleMeta.treeSize}
                </li>
              )}
            </ul>
            {bundleVerdict.errors.length > 0 && (
              <div className="mt-2 border-t border-border pt-2 text-destructive">
                {bundleVerdict.errors.map((err, i) => (
                  <div key={i}>• {err}</div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      <p className="mt-3 text-xs text-muted-foreground">
        Honest boundary: offline verification proves exact 6-wavelength decoding, Merkle inclusion, and append-only
        consistency between two observed tree heads. Detecting a split view across separate users still requires
        comparing signed tree heads out of band or with independent peer witnesses.
      </p>
    </section>
  );
}
