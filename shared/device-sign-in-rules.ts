/** The one admit/refuse decision for QR sign-in, written in WavelengthScript. */
import { callWlsCoreMath, compileWlsCoreMath } from "./wls-core-math";

const RULES = compileWlsCoreMath(`WLS-CORE-MATH/1
field admit(account_open, not_founder, approved, not_expired, holds_key) {
  resonate when account_open == false { collapse "This account is not available." }
  resonate when not_founder == false { collapse "The founder account uses BTC-secret sign-in only." }
  resonate when approved == false { collapse "This device is not approved." }
  resonate when not_expired == false { collapse "This device's approval has expired. Approve it again." }
  resonate when holds_key == false { collapse "This device could not prove it holds its key." }
  collapse "admitted"
}
`);

export function admitDevice(facts: {
  accountOpen: boolean; notFounder: boolean; approved: boolean; notExpired: boolean; holdsKey: boolean;
}): string {
  return callWlsCoreMath(RULES, "admit",
    [facts.accountOpen, facts.notFounder, facts.approved, facts.notExpired, facts.holdsKey]) as string;
}
