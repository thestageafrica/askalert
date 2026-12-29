/**
 * Whether a public random number was really signed by the drand network. Its "quicknet" chain signs the SHA-256 of the round number, as 8 bytes,
 * with BLS: the scheme bls-unchained-g1-rfc9380, a 48-byte signature on G1 and a 96-byte public key on G2. A number that nobody signed, or that
 * was signed for another round, fails here. The curve maths is @noble/curves (MIT), given by the caller.
 */
export const DRAND_CHAIN = '52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971';
export const DRAND_KEY = '83cf0f2896adee7eb8b5f01fcad3912212c437e0073e911fb90022d3e760183c8c4b450b6a0a6c3ac6a5776a2d1064510d1fec758c921cc22b0e17e63aaf4bcb5ed66304de9cf809bd274ca73bab4af5a6e9c76a4bc09e76eae8991ef5ece45a';
const DST = 'BLS_SIG_BLS12381G1_XMD:SHA-256_SSWU_RO_NUL_';

/** The part of `bls12_381` that is used. */
export type Bls = { verifyShortSignature: (signature: string, message: Uint8Array, publicKey: string, options: { DST: string }) => boolean };
export type VerifySignature = (round: number, signature: string) => Promise<boolean>;

export function drandVerifier(bls: Bls, publicKey: string = DRAND_KEY): VerifySignature {
  return async (round, signature) => {
    if (!Number.isSafeInteger(round) || round < 1 || !/^[0-9a-f]{96}$/.test(signature)) return false;
    const bytes = new Uint8Array(8);
    new DataView(bytes.buffer).setBigUint64(0, BigInt(round));
    const message = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    try {
      return bls.verifyShortSignature(signature, message, publicKey, { DST });
    } catch {
      // Not a point on the curve.
      return false;
    }
  };
}
