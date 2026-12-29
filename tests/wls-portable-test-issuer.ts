import { generateKeyPairSync } from "node:crypto";
import { portableKeyId, sealPortableProof, type PortableIssuer } from "../server/wls-portable-issuer";

export function fixturePortableIssuer(notBefore = new Date().toISOString()): PortableIssuer {
  const {publicKey,privateKey} = generateKeyPairSync("ec", {namedCurve:"prime256v1"});
  const spki = publicKey.export({format:"der",type:"spki"}).toString("hex");
  return {keyId:portableKeyId(spki), pin:{spki,kind:"pilot",notBefore}, seal: proof => sealPortableProof(proof,privateKey)};
}
