/** Reviewed literal lock; never regenerate this from whichever source happens to be installed. */
export const P2P_WLS_MANIFEST = `{
  "profile": "WLS-PACKAGE/1",
  "name": "wnsp.p2p-integrity",
  "version": "0.1.0",
  "executionProfile": "WLS-BINARY-STREAM/1",
  "dependencies": {
    "@wls/streaming-hashing": "0.1.0"
  },
  "programs": [
    "stream.sha256"
  ]
}
`;
export const P2P_WLS_LOCK = `{
  "profile": "WLS-LOCK/1",
  "manifestSha256": "60726065d817b170b7d3913773bba3021ba83fbd61692d458a3959a3cc016648",
  "package": {
    "name": "wnsp.p2p-integrity",
    "version": "0.1.0",
    "executionProfile": "WLS-BINARY-STREAM/1"
  },
  "dependencies": [
    {
      "name": "@wls/streaming-hashing",
      "version": "0.1.0",
      "executionProfile": "WLS-BINARY-STREAM/1"
    }
  ],
  "programs": [
    {
      "id": "stream.sha256",
      "sha256": "3c23dd2577286d76b05aa78ec7ac6144ac15945f7e04a62b35edd699c224a6d0"
    }
  ]
}
`;
