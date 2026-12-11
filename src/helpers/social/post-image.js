'use strict';
/**
 * Image attached to a live social post: the draft's imageUrl resolved to bytes.
 * Neon renditions (/neon/api/contents/nodes/<ref>/files/<rendition>) are read through the Neon client,
 * since they are not public; any other https URL (demo, pasted) is fetched directly.
 */

const NEON_FILE = /\/contents\/nodes\/([^/?#]+)\/files\/([^/?#]+)/;
const FETCH_TIMEOUT_MS = 15000;

function imageFromNeonUrl(url) {
  const m = NEON_FILE.exec(String(url || ''));
  return m ? { ref: decodeURIComponent(m[1]), rendition: decodeURIComponent(m[2]) } : null;
}

function sniffImageType(buf) {
  if (!buf || buf.length < 4) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf.length >= 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  if (buf.toString('latin1', 0, 4) === 'GIF8') return 'image/gif';
  return null;
}

/** { buffer, contentType, alt } or null (no image, unreadable, or not an image). Never throws. */
async function loadPostImage({ neon, imageUrl, images = [], fetchImpl = fetch, log = console.log } = {}) {
  if (!imageUrl) return null;
  try {
    const neonFile = imageFromNeonUrl(imageUrl);
    let buffer;
    if (neonFile) {
      buffer = await neon.getNodeFile(neonFile.ref, neonFile.rendition);
    } else if (/^https:\/\//i.test(imageUrl)) {
      const res = await fetchImpl(imageUrl, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      buffer = Buffer.from(await res.arrayBuffer());
    } else {
      throw new Error('unsupported image URL');
    }
    const contentType = sniffImageType(buffer);
    if (!contentType) throw new Error('not an image');
    const match = images.find((img) => img && (img.url === imageUrl || (neonFile && img.ref === neonFile.ref)));
    return { buffer, contentType, alt: (match && match.caption) || '' };
  } catch (err) {
    log(`[social] post image dropped (${String(imageUrl).slice(0, 120)}): ${(err && err.message) || err}`);
    return null;
  }
}

module.exports = { imageFromNeonUrl, sniffImageType, loadPostImage };
