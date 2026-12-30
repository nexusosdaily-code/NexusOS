export interface UnicodeNameSearchRequest { id: number; query: string; offset: number }
export type UnicodeNameSearchResponse =
  | { id: number; version: string; page: { points: number[]; total: number } }
  | { id: number; error: string };
