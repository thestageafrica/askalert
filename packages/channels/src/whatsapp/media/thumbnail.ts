/** 1x1 JPEG used when we cannot downscale without an image library. */
const TINY_JPEG = Uint8Array.from(
  atob(
    '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIQAxAAAAGf/9k=',
  ),
  (char) => char.charCodeAt(0),
);

export function tinyJpegBytes(): Uint8Array {
  return TINY_JPEG;
}

export function buildImagePreview(
  strippedBytes: Uint8Array,
  maxBytes: number,
): { bytes: Uint8Array; degraded: boolean } {
  if (strippedBytes.length > 0 && strippedBytes.length <= maxBytes) {
    return { bytes: strippedBytes, degraded: false };
  }
  return { bytes: TINY_JPEG, degraded: true };
}
