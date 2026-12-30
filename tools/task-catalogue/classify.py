"""Group merged project tasks into public-facing areas for the task catalogue."""
import json
import re

AREAS = [
    ("site", "Website Discovery, Usability & Accessibility",
     r"\bseo\b|crawl|semantic|metadata|meta copy|internal linking|linking|canonical|structured data|sitemap|ai (and static )?html|ai visibility|ai readiness|social (preview|signal|card|sharing)|video (discovery|crawl|structured)|route metadata|microsite|docs (parity|discover|ai)|documentation (ai|route)|indexation|shell performance|load faster|fast-loading|css bundle|enlarg|text spacing|high-contrast|zoom|keyboard|touch|homepage|navigation|readable"),
    ("governance", "Governance, Agreements & Community",
     r"governance|constitution|amendment|compliance dashboard|agreement|\bvote|election|reviewer|trust lineage|family-trust|charity|commission|human-life|succession|containment|founder review"),
    ("encryption", "Encryption & Private Files",
     r"vault|encrypt|locked file|sealed|\bpq\b|post-quantum|device key|second device|ml-kem|key pairing|decrypt|encryption|private-file|private file|participant-held"),
    ("finance", "Wallets, Payments & Bitcoin",
     r"wallet|\bsats?\b|\bnxt\b|lightning|\bbtc\b|bitcoin|rune|staking|\bstake|\bfee|swap|financ|balance|withdraw|payout|reserve|treasury|monetary|invoice|collateral|crowdfund|tokenomic|paid-read|pay for|payments?|bundle (retr|recover|receipt)|debit"),
    ("verify", "Proofs, Ledger & Independent Verification",
     r"verifier|proof|receipt|explorer|\bblock\b|ledger|stage [0-9]|attest|signature|signing|checkpoint|issuer|reconcil|transaction|genesis|photonic ledger|inscription|integrity agent|trust inventory|contract"),
    ("wls", "WavelengthScript Language, Compiler & VM",
     r"wavelengthscript|\bwls\b|compiler|\bvm\b|transpil|python|bytecode|while-loop|loop|formatter|unicode|script|language|interpreter|chained|character|ce.se|ce code|learner|learning|coding workspace|collection program|\bmaps?\b|\bset\b|scenario|classifier|hashing|hash\b|dependency worker|package|\bce\b"),
    ("comms", "Communication, Media & Sharing",
     r"p2p|broadcast|\blive\b|video|media|social|telegram|stream|\bcall\b|calls|nearby|bluetooth|offline|instagram|facebook|reels|camera|microphone|upload|download|file transfer|file exchange|webrtc|relay|\bnotes?\b|nostr|announcement"),
    ("security", "Security, Privacy & Traffic Protection",
     r"refer+er|cooldown|alert|probe|\bbot|csp|security|privacy|private|abuse|geoip|prune|zombie|blocked|forbidden|redirect|lastalerted|allhits|hits|evict|threat|scan|leak|secret|isolat|sandbox|network|loopback|rate limit|traffic|user-agent|scraper|recon|vulnerab|sensitive|credential|unauthenticated"),
    ("physics", "Physics Research & Learning Pages",
     r"\bacts?\b|physics|quantum|compression|photon|bogoliubov|hardware|coil|spectr|oscillat|entangl|squeez|coherent|cavity|polariton|research|campaign|prior art|\blab\b|snic|channel model|channel count|ev_per_joule|energy|constants"),
    ("platform", "Platform Reliability, Testing & Releases",
     r"preload|chunk|vite|plugin|helper|refactor|pattern|cutoff|browser|webkit|firefox|chromium|safari|worker|restart|build|merge|cleanup|test|github|pull request|publish|release|deploy|dependenc|node|vitest|typescript|timeout|watchdog|process|database|migration|server|port|memory|boot|job system|coordinator|evidence|check"),
]
OTHER = ("other", "Other Improvements")
SAFEGUARD = re.compile(r"^(confirm|catch|prove|verify|ensure|make sure|check|guard|keep .* from|prevent|stop)\b", re.I)


def classify(title: str, desc: str = ""):
    for text in (title.lower(), desc[:200].lower()):
        for key, name, pattern in AREAS:
            if re.search(pattern, text):
                return key, name
    return OTHER


def kind(title: str) -> str:
    return "Safeguard" if SAFEGUARD.search(title.strip()) else "Feature"


def load(path="generated-artifacts/merged-tasks.json"):
    tasks = json.load(open(path, encoding="utf8"))
    out = []
    for t in tasks:
        key, area = classify(t["title"], t.get("desc", ""))
        out.append({
            "ref": int(str(t["ref"]).lstrip("#")),
            "title": t["title"].strip(),
            "month": (t.get("created") or "")[:7],
            "area_key": key,
            "area": area,
            "kind": kind(t["title"]),
        })
    out.sort(key=lambda x: x["ref"])
    return out


if __name__ == "__main__":
    import collections
    rows = load()
    c = collections.Counter((r["area"], r["kind"]) for r in rows)
    for (a, k), n in sorted(c.items()):
        print(f"{a:50} {k:10} {n}")
    print(len(rows))
