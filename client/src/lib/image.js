// Client-side picture processing.
//
// **Everything here encodes to WebP (bandwidth).** The five pipelines below
// used to save JPEG, and to pass PNG through LOSSLESSLY whenever the source was
// PNG — which is how `scene_pictures` came to hold the largest rows in the
// schema: a 1024px transparent character cutout is routinely 1–2MB before
// base64. WebP keeps the alpha channel these cutouts need while being several
// times smaller than lossless PNG, and is indistinguishable at the sizes any of
// this is displayed at.
//
// That size is not only a transfer cost. Render's free tier has no persistent
// disk, so the embedded replica is rebuilt on every cold start — which makes the
// whole database a download, several times a day. Shrinking the pictures IS
// shrinking the Turso bill.
//
// **GIFs are never re-encoded**, here or anywhere: a canvas export keeps one
// frame and silently kills the animation. See fileToChatImage.

// One encoder for all five pipelines, so they cannot drift apart on format.
// `alpha` asks for a format that keeps transparency — WebP does, so it is the
// same call either way; the flag exists to make the fallback correct, since a
// browser too old for WebP must fall back to PNG for a cutout and JPEG for a
// photograph.
const WEBP_QUALITY = 0.82;
function encode(canvas, { alpha = false } = {}) {
  const webp = canvas.toDataURL('image/webp', WEBP_QUALITY);
  // toDataURL falls back to PNG when it does not know the type asked for, so a
  // prefix check is how you find out whether WebP was actually honoured.
  if (webp.startsWith('data:image/webp')) {
    return { imageData: webp.split(',')[1], imageMimeType: 'image/webp' };
  }
  const fallback = alpha ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', 0.85);
  return {
    imageData: fallback.split(',')[1],
    imageMimeType: alpha ? 'image/png' : 'image/jpeg',
  };
}

// Portraits: 512px is ample — the largest frame any portrait renders in is a
// character card, and the rest are 24–48px thumbnails.
const MAX_WIDTH = 512;

export function fileToPortrait(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('could not read file'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('not a readable image'));
      img.onload = () => {
        const scale = Math.min(1, MAX_WIDTH / img.width);
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(encode(canvas));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

// **These used to BUILD the picture; now they just point at it.**
//
// Every row arrives from the server already carrying `image_url` — the server
// knows which table a row came from, which is the one thing a row cannot tell
// you about itself, so it is the only place the URL can be assembled. Keeping
// the signature identical is deliberate: all eleven call sites are untouched by
// the change from base64 to URLs.
//
// Why it mattered: a `data:` URI is not a URL, so nothing caches it — every
// portrait was re-downloaded on every page load and every phone unlock, and the
// scene backdrop rode along on every drag and every pen stroke. Behind a URL
// keyed by content hash (see server/images.js), each picture is fetched once.
export const portraitSrc = (record) => record?.image_url ?? null;

// **The only `data:` URI left in the app**, and the one place it is still
// right: a picture the person chose a moment ago and has not saved yet. Those
// bytes came out of this browser's own canvas and have never touched the
// network, so there is no URL to point at and nothing to cache.
export const localPreviewSrc = (picture) =>
  picture?.imageData
    ? `data:${picture.imageMimeType || 'image/jpeg'};base64,${picture.imageData}`
    : null;

// Chat images/GIFs: never persisted long-term (wiped on Clear Chat and on
// every server restart), so a wider cap than Moves/Tells' 128px thumbnails
// is fine. GIFs are sent as their raw uploaded bytes rather than redrawn
// onto a canvas — canvas re-export only ever keeps one frame, which would
// silently kill the animation.
const CHAT_MAX_WIDTH = 480;
// **1MB, down from 4 (bandwidth).** A GIF is the largest object this system
// can produce, it is stored raw (re-encoding would flatten the animation, which
// is the whole point of posting one), and it used to be echoed to every socket
// AND re-sent inside GET /api/chat on every page load for as long as it stayed
// in the readable tail. It is a URL now rather than an inline payload, so it is
// fetched once per person — but 4MB was still four times more than a reaction
// image needs to be.
const CHAT_GIF_MAX_BYTES = 1024 * 1024;

export function fileToChatImage(file) {
  if (file.type === 'image/gif') {
    return new Promise((resolve, reject) => {
      if (file.size > CHAT_GIF_MAX_BYTES) {
        reject(new Error('GIF too large (max 1MB)'));
        return;
      }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('could not read file'));
      reader.onload = () => {
        resolve({
          imageData: reader.result.split(',')[1],
          imageMimeType: 'image/gif',
        });
      };
      reader.readAsDataURL(file);
    });
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('could not read file'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('not a readable image'));
      img.onload = () => {
        const scale = Math.min(1, CHAT_MAX_WIDTH / img.width);
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        const png = file.type === 'image/png';
        resolve(encode(canvas, { alpha: png }));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

// **Big pictures keep their quality (decided, play feedback: "much worse than
// those I am uploading").** Scene Pictures, Scene backdrops and Combat maps are
// shown at real screen size, so they are no longer squeezed through the
// thumbnail settings: a picture already within its cap is **stored exactly as
// uploaded** (a 1920×1080 JPEG or WebP keeps every pixel and its own
// compression); only a larger one is scaled down, and re-encoded at WebP 0.92.
// A heavy PNG (a photo saved as PNG) becomes near-lossless WebP 0.95 rather
// than shipping megabytes of base64. Socket.io takes 8MB, so even a 4K map fits.
const KEEP_AS_IS = new Set(['image/jpeg', 'image/webp', 'image/png']);
const PNG_KEEP_BYTES = 2.5 * 1024 * 1024; // a lean PNG (a cutout) stays PNG
const KEEP_BYTES = 5 * 1024 * 1024;
const LARGE_QUALITY = 0.92;

const readAsDataUrl = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('could not read file'));
    reader.onload = () => resolve(reader.result);
    reader.readAsDataURL(file);
  });
const loadImage = (src) =>
  new Promise((resolve, reject) => {
    const img = new Image();
    img.onerror = () => reject(new Error('not a readable image'));
    img.onload = () => resolve(img);
    img.src = src;
  });

// `maxWidth` caps the width, `maxSide` the longest side (either or both).
async function fileToLargeImage(file, { maxWidth = Infinity, maxSide = Infinity } = {}) {
  const dataUrl = await readAsDataUrl(file);
  const img = await loadImage(dataUrl);
  const scale = Math.min(1, maxWidth / img.width, maxSide / Math.max(img.width, img.height));
  const png = file.type === 'image/png';
  if (scale === 1 && KEEP_AS_IS.has(file.type) && file.size <= (png ? PNG_KEEP_BYTES : KEEP_BYTES)) {
    return { imageData: String(dataUrl).split(',')[1], imageMimeType: file.type };
  }
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(img.width * scale);
  canvas.height = Math.round(img.height * scale);
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const quality = scale === 1 ? 0.95 : LARGE_QUALITY;
  const webp = canvas.toDataURL('image/webp', quality);
  if (webp.startsWith('data:image/webp')) return { imageData: webp.split(',')[1], imageMimeType: 'image/webp' };
  const fallback = png ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', quality);
  return { imageData: fallback.split(',')[1], imageMimeType: png ? 'image/png' : 'image/jpeg' };
}

// A Scene Picture: a Character's or Temp NPC's art for the stage, shown at
// real screen height (2048px covers a 1080p screen at 2× too). No crop step:
// the art is already framed the way it's meant to show.
const SCENE_PICTURE_MAX_SIDE = 2048;
export const fileToScenePicture = (file) => fileToLargeImage(file, { maxSide: SCENE_PICTURE_MAX_SIDE });

// A Scene's fullscreen backdrop: up to 4K wide, so a 1920×1080 picture is
// stored untouched.
const SCENE_BACKGROUND_MAX_WIDTH = 3840;
export const fileToSceneBackground = (file) => fileToLargeImage(file, { maxWidth: SCENE_BACKGROUND_MAX_WIDTH });

// A Combat map (the Combat Background): zoomed into, so up to 4096px on its
// longest side — a square battle map keeps its detail.
const COMBAT_MAP_MAX_SIDE = 4096;
export const fileToCombatMap = (file) => fileToLargeImage(file, { maxSide: COMBAT_MAP_MAX_SIDE });

// Small square-ish art for Moves and Tells: cap the longest side at 128px,
// keeping PNG (with transparency) when the source is PNG.
export function fileToSmallImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('could not read file'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('not a readable image'));
      img.onload = () => {
        const scale = Math.min(1, 128 / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        const png = file.type === 'image/png';
        resolve(encode(canvas, { alpha: png }));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}
