/**
 * Largest encrypted blob accepted by /api/ipfs. Vercel rejects function request
 * bodies above 4.5 MB, so stay under that.
 */
export const MAX_UPLOAD_BYTES = 4_000_000;
