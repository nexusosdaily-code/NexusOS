import { Check, Minus, X } from "lucide-react";
import {
  VAULT_VISIBILITY_LIMITS,
  VAULT_VISIBILITY_ROWS,
  VISIBILITY_PARTIES,
  type VisibilityLevel,
} from "@/lib/vault-visibility";

export const VAULT_VISIBILITY_SECTION_ID = "vault-who-can-see";

const levelText: Record<VisibilityLevel, string> = { yes: "Can see", partly: "Partly", no: "Can\u2019t see" };
const levelStyle: Record<VisibilityLevel, string> = {
  yes: "bg-[#eceae0] text-[#4f5d55]",
  partly: "bg-[#f7eedc] text-[#795d32]",
  no: "bg-[#e3efe8] text-[#1e5c4c]",
};
const LevelIcon = ({ level }: { level: VisibilityLevel }) =>
  level === "yes" ? <Check className="h-3 w-3" aria-hidden /> : level === "no" ? <X className="h-3 w-3" aria-hidden /> : <Minus className="h-3 w-3" aria-hidden />;

/**
 * Plain-language disclosure of what each party can see for a shared locked file.
 * Phones get one card per item (cells stack with their party label); wider screens get a table.
 */
export function VaultVisibilityTable({ className = "" }: { className?: string }) {
  return <section
    id={VAULT_VISIBILITY_SECTION_ID}
    tabIndex={-1}
    aria-labelledby="vault-who-can-see-title"
    data-testid="vault-visibility"
    className={`scroll-mt-4 rounded-2xl border border-[#d6d3c8] bg-[#f8f7f1] p-4 outline-none sm:p-5 ${className}`}
  >
    <h2 id="vault-who-can-see-title" className="text-sm font-semibold text-[#2b3934]">What each party can see</h2>
    <p className="mt-1 text-[11px] leading-relaxed text-[#6f7a70]">When a locked file is shared: what the sender, the recipient, our server, mirrors and anyone watching the network can see.</p>

    {/* The table scrolls inside its own box if it is ever wider than the screen, so the page never scrolls sideways. */}
    <div className="mt-3 max-w-full overflow-x-auto" style={{ maxWidth: "100%", overflowX: "auto" }} data-testid="vault-visibility-scroll">
    <table className="block w-full text-left text-[11px] leading-relaxed text-[#40524e] sm:table" data-testid="vault-visibility-table">
      <thead className="hidden sm:table-header-group">
        <tr className="border-b border-[#d9d6cb]">
          <th scope="col" className="py-2 pr-3 font-semibold text-[#344540]">What</th>
          {VISIBILITY_PARTIES.map(party => <th key={party.id} scope="col" className="px-2 py-2 font-semibold text-[#344540]">{party.label}</th>)}
        </tr>
      </thead>
      <tbody className="block space-y-2 sm:table-row-group sm:space-y-0">
        {VAULT_VISIBILITY_ROWS.map(row => <tr key={row.id} className="block rounded-xl border border-[#e4e2d8] bg-[#fdfcf8] p-3 sm:table-row sm:rounded-none sm:border-0 sm:border-b sm:bg-transparent sm:p-0" data-testid={`vault-visibility-row-${row.id}`}>
          <th scope="row" className="block pb-1 text-xs font-semibold text-[#2b3934] sm:table-cell sm:py-2.5 sm:pr-3 sm:align-top">{row.item}</th>
          {VISIBILITY_PARTIES.map(party => {
            const cell = row.cells[party.id];
            return <td key={party.id} className="block py-1 sm:table-cell sm:px-2 sm:py-2.5 sm:align-top" data-testid={`vault-visibility-${row.id}-${party.id}`} data-level={cell.level}>
              <span className="mr-1.5 font-semibold text-[#5f6d64] sm:hidden">{party.label}:</span>
              <span className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider ${levelStyle[cell.level]}`}><LevelIcon level={cell.level} />{levelText[cell.level]}</span>
              <span className="mt-0.5 block text-[#5d6b63]">{cell.note}</span>
            </td>;
          })}
        </tr>)}
      </tbody>
    </table>
    </div>

    <h3 className="mt-4 text-[10px] font-bold uppercase tracking-[.14em] text-[#728076]">Limits</h3>
    <ul className="mt-2 grid gap-2 sm:grid-cols-2" data-testid="vault-visibility-limits">
      {VAULT_VISIBILITY_LIMITS.map(limit => <li key={limit.id} className="rounded-xl border border-[#e2c89d] bg-[#f7eedc] px-3 py-2.5 text-[11px] leading-relaxed text-[#6d5328]" data-testid={`vault-visibility-limit-${limit.id}`}>
        <strong className="text-[#5c4420]">{limit.title}</strong> {limit.text}
      </li>)}
    </ul>
  </section>;
}
