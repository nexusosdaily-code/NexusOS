import { describe, expect, it } from "vitest";
import { captureOpenedWlsInvite, readWlsInviteLink, readWlsReceiptId, readWlsRequestId, takeOpenedWlsInvite, watchWlsFileLinks, wlsInviteLink, wlsReceiptPath, wlsRequestPath } from "./wls-invite-link";

const origin = "https://nexus.invalid", token = "a".repeat(64);
const link = wlsInviteLink(origin, token);

describe("WLS invite links", () => {
  it("round-trips only the exact same-site fragment", () => {
    expect(readWlsInviteLink(` ${link} `, origin)).toBe(token);
    for (const invalid of [
      link.replace(origin, "https://foreign.invalid"),
      link.replace(origin, `${origin}@foreign.invalid`),
      link.replace("/workspace", "/./workspace"),
      link.replace("#", "?#"),
      link.replace("v1=", "v2="),
      link + "&redirect=/auth", link + "a", "javascript:alert(1)",
    ]) expect(() => readWlsInviteLink(invalid, origin)).toThrow();
  });
  it("scrubs the opened fragment before handing it off once", () => {
    const location = new URL(link) as unknown as Location;
    let replaced = "";
    const history = { state: null, replaceState: (_state: unknown, _unused: string, url: string) => { replaced = url; } } as unknown as History;
    captureOpenedWlsInvite(location, history);
    expect(replaced).toBe("/workspace/wls-files");
    expect(takeOpenedWlsInvite()).toBe(token);
    expect(takeOpenedWlsInvite()).toBeNull();
  });
  it("handles new invites in an already-open tab without changing direct request links", () => {
    const location = new URL("/workspace/wls-files", origin);
    const browser = Object.assign(new EventTarget(), { location, history: {
      state: null, replaceState: (_state: unknown, _unused: string, url: string) => { location.href = new URL(url, origin).href; },
    } });
    const opened: unknown[] = [];
    const stop = watchWlsFileLinks(browser as unknown as Window, () => opened.push([location.hash, takeOpenedWlsInvite()]));
    const secondToken = "b".repeat(64), path = wlsRequestPath("00000000-0000-4000-8000-000000000001");
    for (const url of [link, wlsInviteLink(origin, secondToken), origin + path]) {
      location.href = url; browser.dispatchEvent(new Event("hashchange"));
    }
    expect(opened).toEqual([["", token], ["", secondToken], [new URL(path, origin).hash, null]]);
    stop();
    location.href = link; browser.dispatchEvent(new Event("hashchange"));
    expect(opened).toHaveLength(3);
  });
  it("uses a separate, non-authorising fragment for direct request links", () => {
    const id = "00000000-0000-4000-8000-000000000001";
    const url = new URL(wlsRequestPath(id), origin);
    expect(url.pathname).toBe("/workspace/wls-files");
    expect(url.search).toBe("");
    expect(readWlsRequestId(url.hash)).toBe(id);
    expect(readWlsRequestId(url.hash + "&other=1")).toBeUndefined();
    expect(readWlsRequestId(new URL(link).hash)).toBeUndefined();
    expect(() => readWlsInviteLink(url.href, origin)).toThrow();
    expect(() => wlsRequestPath("//another.invalid")).toThrow();
  });
  it("links exact receipt IDs without treating the link as an invite or a transfer request", () => {
    const id = "00000000-0000-4000-8000-000000000001";
    const url = new URL(wlsReceiptPath(id)!, origin);
    expect(url.pathname).toBe("/workspace/wls-files");
    expect(url.search).toBe("");
    expect(readWlsReceiptId(url.hash)).toBe(id);
    expect(readWlsRequestId(url.hash)).toBeUndefined();
    expect(readWlsReceiptId(url.hash + "/other")).toBeUndefined();
    expect(readWlsReceiptId(new URL(wlsRequestPath(id), origin).hash)).toBeUndefined();
    expect(wlsReceiptPath("unavailable")).toBeUndefined();
  });
});
