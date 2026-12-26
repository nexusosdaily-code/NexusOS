/**
 * Rules for NEW usernames only. Existing accounts sign in unchanged.
 */
const INVISIBLE = /[\p{C}\p{Default_Ignorable_Code_Point}\u2800]/u;

/** Returns why a new username is refused, or null when it is acceptable. */
export function newUsernameProblem(name: string): string | null {
  if (INVISIBLE.test(name)) return "Usernames can't contain hidden characters";
  if (name !== name.trim() || /\s{2}|[^\S ]/u.test(name)) return "Usernames can't start or end with a space, or contain extra spaces";
  if (name !== name.normalize("NFKC")) return "Please use standard letters and numbers in your username";
  if (/\p{Script=Latin}/u.test(name) && /[\p{Script=Cyrillic}\p{Script=Greek}]/u.test(name)) {
    return "Usernames can't mix Latin letters with Cyrillic or Greek letters";
  }
  return null;
}

/**
 * The characters the name-derived Ψ address is calculated from: printable ASCII,
 * upper-cased. Two names with the same key display the same address.
 */
export function addressNameKey(name: string): string {
  return name.toUpperCase().replace(/[^ -~]/g, "");
}
