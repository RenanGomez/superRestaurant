/**
 * The capture card shows the photo as a full-width 96 px strip, so a 16:9 landscape frame
 * loses the least when it is cropped again by `object-cover`.
 */
export const MENU_PHOTO_CARD_ASPECT = 16 / 9;
/** 100% fills the frame with the image (cover). Smaller values zoom out until the whole image fits. */
export const MENU_PHOTO_DEFAULT_ZOOM = 1;
export const MENU_PHOTO_MAX_ZOOM = 4;
export const MENU_PHOTO_ZOOM_STEP = 0.1;
export const MENU_PHOTO_PAN_STEP = 0.1;

export interface MenuPhotoCropRect {
  readonly height: number;
  readonly width: number;
  readonly x: number;
  readonly y: number;
}

export interface MenuPhotoCropInput {
  readonly aspect?: number;
  /** -1 is the left/top edge of the image, 1 the right/bottom edge, 0 the center. */
  readonly panX: number;
  readonly panY: number;
  readonly sourceHeight: number;
  readonly sourceWidth: number;
  /** 1 fills the frame with the image (cover); smaller values zoom out, larger values zoom in. */
  readonly zoom: number;
}

export interface MenuPhotoDrawRect {
  readonly height: number;
  readonly width: number;
  readonly x: number;
  readonly y: number;
}

function safeSource(value: number): number {
  return Number.isFinite(value) ? Math.max(1, value) : 1;
}

function safeAspect(aspect: number | undefined): number {
  return aspect !== undefined && Number.isFinite(aspect) && aspect > 0 ? aspect : MENU_PHOTO_CARD_ASPECT;
}

/**
 * Smallest zoom that keeps the whole source image inside the frame. For images whose aspect
 * differs from the frame this is below 1 (e.g. 0.5625 for a square in a 16:9 frame); the frame
 * then shows white bars on the shorter axis instead of cropping the photo.
 */
export function menuPhotoFitZoom(
  sourceWidth: number,
  sourceHeight: number,
  aspect: number = MENU_PHOTO_CARD_ASPECT,
): number {
  const sourceW = safeSource(sourceWidth);
  const sourceH = safeSource(sourceHeight);
  const frameAspect = safeAspect(aspect);
  const baseHeight = Math.min(sourceH, sourceW / frameAspect);
  const baseWidth = baseHeight * frameAspect;
  return Math.min(baseWidth / sourceW, baseHeight / sourceH);
}

export function clampMenuPhotoZoom(value: number, minimum: number = MENU_PHOTO_DEFAULT_ZOOM): number {
  const lower = Number.isFinite(minimum) && minimum > 0 ? Math.min(minimum, MENU_PHOTO_MAX_ZOOM) : MENU_PHOTO_DEFAULT_ZOOM;
  if (!Number.isFinite(value)) return lower;
  return Math.min(MENU_PHOTO_MAX_ZOOM, Math.max(lower, value));
}

export function clampMenuPhotoPan(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(-1, value));
}

/**
 * Source-pixel rectangle that the frame shows. Zoom 1 is the largest rectangle with the
 * requested aspect that fits inside the image, so panning can never expose an empty edge.
 * Below 1 the rectangle grows beyond the image on the shorter axis; that slack is the white
 * margin drawn around the whole photo at the minimum (fit) zoom.
 */
export function menuPhotoCropRect({ aspect, panX, panY, sourceHeight, sourceWidth, zoom }: MenuPhotoCropInput): MenuPhotoCropRect {
  const sourceW = safeSource(sourceWidth);
  const sourceH = safeSource(sourceHeight);
  const frameAspect = safeAspect(aspect);
  const fitZoom = menuPhotoFitZoom(sourceW, sourceH, frameAspect);
  const safeZoom = clampMenuPhotoZoom(zoom, fitZoom);
  const baseHeight = Math.min(sourceH, sourceW / frameAspect);
  const baseWidth = baseHeight * frameAspect;
  const width = baseWidth / safeZoom;
  const height = baseHeight / safeZoom;
  const slackX = (sourceW - width) / 2;
  const slackY = (sourceH - height) / 2;
  return {
    height,
    width,
    x: slackX * (1 + clampMenuPhotoPan(panX)),
    y: slackY * (1 + clampMenuPhotoPan(panY)),
  };
}

/**
 * Where the whole source image lands inside a frame of frameWidth × frameHeight. The canvas is
 * painted white first; for zoom >= 1 the image overflows (crops), and for zoom < 1 white bars
 * remain around the part shorter than the frame without cutting the photo.
 */
export function menuPhotoDrawRect(
  input: MenuPhotoCropInput,
  frameWidth: number,
  frameHeight: number,
): MenuPhotoDrawRect {
  const sourceW = safeSource(input.sourceWidth);
  const sourceH = safeSource(input.sourceHeight);
  const frameW = safeSource(frameWidth);
  const frameH = safeSource(frameHeight);
  const rect = menuPhotoCropRect(input);
  const scaleX = frameW / rect.width;
  const scaleY = frameH / rect.height;
  const x = -rect.x * scaleX;
  const y = -rect.y * scaleY;
  return {
    height: sourceH * scaleY,
    width: sourceW * scaleX,
    x: x === 0 ? 0 : x,
    y: y === 0 ? 0 : y,
  };
}
