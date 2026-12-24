import { useMemo } from "react";
import { tryEncodeKeyCheckToSpectralGap } from "@shared/wls-spectral-gap";
import { swatchForWavelength } from "@shared/wls-spectral-swatches";

export function SpectralGapKeyCheck({
  hexDigest,
  label = "Spectral key check",
  testId,
}: {
  hexDigest: string | null | undefined;
  label?: string;
  testId?: string;
}) {
  const check = useMemo(() => tryEncodeKeyCheckToSpectralGap(hexDigest), [hexDigest]);
  const swatches = useMemo(
    () => (check ? check.wavelengths.map((nm) => swatchForWavelength(nm)) : []),
    [check],
  );
  if (!check) return null;

  return (
    <div
      className="mt-2 rounded-lg border border-[#cfd8cf] bg-[#f7f8f3] px-2.5 py-2 text-[10px] text-[#355248] min-w-0"
      data-testid={testId}
    >
      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
        <span className="font-semibold text-[#233d35]">{label}:</span>
        <span
          className="inline-flex flex-wrap items-center gap-1 min-w-0"
          data-testid={testId ? `${testId}-swatches` : "spectral-key-check-swatches"}
        >
          {check.wavelengths.map((nm, i) => {
            const swatch = swatches[i];
            return (
              <span
                key={i}
                className="inline-flex items-center gap-1 rounded-full border border-black/15 px-1.5 py-0.5 text-[9px] font-medium leading-none"
                style={{ backgroundColor: swatch.hex, color: swatch.textHex }}
                title={`${swatch.name} · ${nm.toFixed(1)} nm (bin ${check.bins[i]})`}
              >
                <span>{swatch.name}</span>
              </span>
            );
          })}
        </span>
      </div>
      <div className="mt-1 font-mono text-[10px] text-[#2c4a40] break-words min-w-0">
        {check.compactLabel}
      </div>
      <p className="mt-1 text-[10px] leading-snug text-[#5b6f66] break-words">
        Compare these 6 high-contrast colors and wavelengths out of band to spot a swapped key. Visual encoding of the SHA-256 key ID ({check.profile}), not a separate lock.
      </p>
    </div>
  );
}
