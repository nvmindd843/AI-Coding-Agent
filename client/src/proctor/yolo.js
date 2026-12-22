/**
 * Phone detection with YOLOv8-nano (COCO), run through onnxruntime-web.
 * Much stronger on phones than the small CenterNet model Human ships with.
 *
 * Only the shared maths lives here (no browser or runtime imports), so it can be
 * tested in Node. The model takes a 640x640 picture and returns [1, 84, 8400]:
 * for each of 8400 candidate boxes, 4 box numbers then 80 class scores.
 */
export const INPUT = 640;
export const PHONE_CLASS = 67; // "cell phone" in COCO
export const PERSON_CLASS = 0;

/** A 640x640 RGBA picture (what canvas.getImageData gives) -> the model's float32 CHW input. */
export function toTensorData(rgba) {
  const n = INPUT * INPUT;
  const out = new Float32Array(3 * n);
  for (let i = 0; i < n; i += 1) {
    out[i] = rgba[i * 4] / 255;
    out[n + i] = rgba[i * 4 + 1] / 255;
    out[2 * n + i] = rgba[i * 4 + 2] / 255;
  }
  return out;
}

/** The best score any of the 8400 candidate boxes gives to one class. */
export function bestScore(data, dims, cls) {
  const anchors = dims[2];
  const row = (4 + cls) * anchors;
  let best = 0;
  for (let i = 0; i < anchors; i += 1) if (data[row + i] > best) best = data[row + i];
  return best;
}

/** How many separate boxes of a class are above a threshold (coarse, no overlap merging). */
export function countAbove(data, dims, cls, threshold) {
  const anchors = dims[2];
  const row = (4 + cls) * anchors;
  let n = 0;
  for (let i = 0; i < anchors; i += 1) if (data[row + i] >= threshold) n += 1;
  return n;
}

/** Best (class, score) overall: used by the debug panel. */
export function topClass(data, dims) {
  const anchors = dims[2];
  let bestC = -1;
  let bestS = 0;
  for (let c = 0; c < dims[1] - 4; c += 1) {
    const row = (4 + c) * anchors;
    for (let i = 0; i < anchors; i += 1) if (data[row + i] > bestS) { bestS = data[row + i]; bestC = c; }
  }
  return { cls: bestC, score: bestS };
}
/** Best box of a class: score plus centre and size in the 640x640 model picture. */
export function bestBox(data, dims, cls) {
  const anchors = dims[2];
  const row = (4 + cls) * anchors;
  let best = 0;
  let at = -1;
  for (let i = 0; i < anchors; i += 1) if (data[row + i] > best) { best = data[row + i]; at = i; }
  if (at < 0) return { score: 0, cx: 0, cy: 0, w: 0, h: 0 };
  return { score: best, cx: data[at], cy: data[anchors + at], w: data[2 * anchors + at], h: data[3 * anchors + at] };
}