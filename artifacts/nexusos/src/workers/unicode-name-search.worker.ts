import { UNICODE_NAMES_VERSION } from "@shared/unicode-character-names";
import { createCachedUnicodeNameSearch } from "../lib/unicode-name-search-cache";
import type { UnicodeNameSearchRequest, UnicodeNameSearchResponse } from "../lib/unicode-name-search-protocol";

const search = createCachedUnicodeNameSearch();
self.onmessage = (event: MessageEvent<UnicodeNameSearchRequest>) => {
  const { id, query, offset } = event.data;
  let response: UnicodeNameSearchResponse;
  try {
    response = { id, version: UNICODE_NAMES_VERSION, page: search(query, offset) };
  } catch (error) {
    response = { id, error: error instanceof Error ? error.message : "Unicode name search failed" };
  }
  self.postMessage(response);
};
