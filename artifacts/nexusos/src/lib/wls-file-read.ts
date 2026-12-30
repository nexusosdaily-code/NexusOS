import { WLS_FILE_MAX_BYTES, WLS_FILE_PROFILE, type WlsFileBlock, type WlsFileOperation } from "@shared/wls-file-execution";

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const digest = /^[a-f0-9]{64}$/;
const record = (value: unknown): value is Record<string, any> => !!value && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown, max: number) => typeof value === "string" && value.length > 0 && value.length <= max;
const time = (value: unknown) => value === null || (text(value, 40) && Number.isFinite(Date.parse(value as string)));
const keys = (value: Record<string, unknown>, allowed: string) => Object.keys(value).every(key => allowed.split(",").includes(key));
const fail = (): never => { throw new Error("WLS evidence response could not be verified; refresh this workspace"); };
function block(value: unknown): WlsFileBlock {
  if (!record(value) || !keys(value, "id,number,hash,previousHash,commitment,receiptId,integrity") ||
      !uuid.test(value.id) || !Number.isSafeInteger(value.number) || value.number < 0 ||
      ![value.hash, value.previousHash, value.commitment].every(x => typeof x === "string" && digest.test(x)) ||
      !["linkage_checked", "unavailable"].includes(value.integrity) ||
      !(uuid.test(value.receiptId) || (value.integrity === "unavailable" && value.receiptId === "unavailable"))) return fail();
  return value as WlsFileBlock;
}
export function readWlsFileBlocks(value: unknown): WlsFileBlock[] {
  if (!Array.isArray(value) || value.length > 50) return fail();
  const result = value.map(block);
  if (new Set(result.map(row => row.id)).size !== result.length) return fail();
  return result;
}
export function readWlsFileOperations(value: unknown, owner: string): WlsFileOperation[] {
  if (!Array.isArray(value) || value.length > 50) return fail();
  const result = value.map(row => {
    if (!record(row) || !keys(row, "id,recipient,name,size,digest,senderId,recipientId,source,programHash,profile,cycles,state,acceptedAt,verifiedAt,acknowledgedAt,receiptId,block,ackToken") ||
      !uuid.test(row.id) || !text(row.recipient, 256) || !text(row.name, 128) ||
      !Number.isSafeInteger(row.size) || row.size < 1 || row.size > WLS_FILE_MAX_BYTES || !digest.test(row.digest) ||
      !text(row.senderId, 128) || !text(row.recipientId, 128) || row.senderId === row.recipientId ||
      ![row.senderId, row.recipientId].includes(owner) || !text(row.source, 8000) || !digest.test(row.programHash) ||
      row.profile !== WLS_FILE_PROFILE || !Number.isSafeInteger(row.cycles) || row.cycles < 1 || row.cycles > 2048 ||
      !["requested", "accepted", "verified", "acknowledged", "receipted", "included", "cancelled"].includes(row.state) ||
      ![row.acceptedAt, row.verifiedAt, row.acknowledgedAt].every(time) ||
      (row.receiptId !== null && !uuid.test(row.receiptId))) return fail();
    if (row.state === "requested" && (row.acceptedAt || row.verifiedAt || row.acknowledgedAt)) return fail();
    if (["accepted", "verified", "acknowledged", "receipted", "included"].includes(row.state) && !row.acceptedAt) return fail();
    if (["verified", "acknowledged", "receipted", "included"].includes(row.state) && !row.verifiedAt) return fail();
    if (["acknowledged", "receipted", "included"].includes(row.state) !== !!row.acknowledgedAt) return fail();
    if (["receipted", "included"].includes(row.state) !== !!row.receiptId) return fail();
    if (row.state === "included") {
      const linked = block(row.block);
      if (linked.receiptId !== row.receiptId) return fail();
    } else if (row.block !== null) return fail();
    if (row.ackToken !== undefined && (owner !== row.recipientId || row.state !== "verified" || !digest.test(row.ackToken))) return fail();
    return row as WlsFileOperation;
  });
  if (new Set(result.map(row => row.id)).size !== result.length) return fail();
  return result;
}
