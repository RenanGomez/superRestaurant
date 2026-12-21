import assert from "node:assert/strict";
import test from "node:test";
import {
  clampMenuPhotoPan, clampMenuPhotoZoom, MENU_PHOTO_CARD_ASPECT, MENU_PHOTO_DEFAULT_ZOOM, MENU_PHOTO_MAX_ZOOM,
  menuPhotoCropRect, menuPhotoDrawRect, menuPhotoFitZoom,
} from "./menu-photo-crop.js";

function closeTo(actual: number, expected: number): void {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} is not close to ${expected}`);
}

test("zoom is clamped to the allowed range and falls back to the minimum", () => {
  assert.equal(clampMenuPhotoZoom(0), MENU_PHOTO_DEFAULT_ZOOM);
  assert.equal(clampMenuPhotoZoom(-3), MENU_PHOTO_DEFAULT_ZOOM);
  assert.equal(clampMenuPhotoZoom(9), MENU_PHOTO_MAX_ZOOM);
  assert.equal(clampMenuPhotoZoom(2.5), 2.5);
  assert.equal(clampMenuPhotoZoom(Number.NaN), MENU_PHOTO_DEFAULT_ZOOM);
  assert.equal(clampMenuPhotoZoom(0.3, 0.5625), 0.5625);
  assert.equal(clampMenuPhotoZoom(Number.NaN, 0.5625), 0.5625);
});

test("pan is clamped to -1..1 and invalid input goes back to the center", () => {
  assert.equal(clampMenuPhotoPan(-9), -1);
  assert.equal(clampMenuPhotoPan(9), 1);
  assert.equal(clampMenuPhotoPan(0.4), 0.4);
  assert.equal(clampMenuPhotoPan(Number.NaN), 0);
});

test("zoom 1 uses the largest frame with the card aspect inside the image", () => {
  const wide = menuPhotoCropRect({ panX: 0, panY: 0, sourceHeight: 900, sourceWidth: 1600, zoom: 1 });
  closeTo(wide.height, 900);
  closeTo(wide.width, 1600);
  assert.equal(wide.x, 0);
  assert.equal(wide.y, 0);
  closeTo(wide.width / wide.height, MENU_PHOTO_CARD_ASPECT);

  const square = menuPhotoCropRect({ panX: 0, panY: 0, sourceHeight: 1000, sourceWidth: 1000, zoom: 1 });
  closeTo(square.height, 1000 / MENU_PHOTO_CARD_ASPECT);
  closeTo(square.width, 1000);
  assert.equal(square.x, 0);
  closeTo(square.y, (1000 - square.height) / 2);

  const portrait = menuPhotoCropRect({ panX: 0, panY: 0, sourceHeight: 1600, sourceWidth: 900, zoom: 1 });
  closeTo(portrait.width, 900);
  closeTo(portrait.height, 900 / MENU_PHOTO_CARD_ASPECT);
  closeTo(portrait.x, 0);
  closeTo(portrait.y, (1600 - portrait.height) / 2);
});

test("zoom below the fit minimum behaves like fit and shows the whole image", () => {
  const fit = menuPhotoFitZoom(1000, 1000);
  closeTo(fit, 9 / 16);
  const min = menuPhotoCropRect({ panX: 0.7, panY: -0.2, sourceHeight: 1000, sourceWidth: 1000, zoom: fit });
  const invalid = menuPhotoCropRect({ panX: 0.7, panY: -0.2, sourceHeight: 1000, sourceWidth: 1000, zoom: 0 });
  assert.deepEqual(invalid, min);
  closeTo(min.height, 1000);
  assert.ok(min.width > 1000, "square image uses the full height and leaves side margins");
});

test("fit zoom draws the whole square and portrait photos centered with white bars", () => {
  const squareFit = menuPhotoFitZoom(1000, 1000);
  const square = menuPhotoDrawRect({ panX: 0, panY: 0, sourceHeight: 1000, sourceWidth: 1000, zoom: squareFit }, 640, 360);
  closeTo(square.x, 140);
  closeTo(square.y, 0);
  closeTo(square.width, 360);
  closeTo(square.height, 360);

  const portraitFit = menuPhotoFitZoom(900, 1600);
  closeTo(portraitFit, (900 / 1600) / MENU_PHOTO_CARD_ASPECT);
  const portrait = menuPhotoDrawRect({ panX: 0, panY: 0, sourceHeight: 1600, sourceWidth: 900, zoom: portraitFit }, 640, 360);
  closeTo(portrait.x, 218.75);
  closeTo(portrait.y, 0);
  closeTo(portrait.width, 202.5);
  closeTo(portrait.height, 360);

  closeTo(menuPhotoFitZoom(1600, 900), 1);
});

test("zooming out halfway between cover and fit leaves bars without stretching", () => {
  const mid = menuPhotoDrawRect({ panX: 0, panY: 0, sourceHeight: 1000, sourceWidth: 1000, zoom: 0.8 }, 640, 360);
  closeTo(mid.x, 64);
  closeTo(mid.y, -76);
  closeTo(mid.width, 512);
  closeTo(mid.height, 512);
});

test("at cover zoom the whole frame is filled and centered", () => {
  const draw = menuPhotoDrawRect({ panX: 0, panY: 0, sourceHeight: 900, sourceWidth: 1600, zoom: 1 }, 640, 360);
  assert.equal(draw.x, 0);
  assert.equal(draw.y, 0);
  closeTo(draw.width, 640);
  closeTo(draw.height, 360);
});

test("zooming in halves the frame when the zoom doubles", () => {
  const base = menuPhotoCropRect({ panX: 0, panY: 0, sourceHeight: 900, sourceWidth: 1600, zoom: 1 });
  const zoomed = menuPhotoCropRect({ panX: 0, panY: 0, sourceHeight: 900, sourceWidth: 1600, zoom: 2 });
  closeTo(zoomed.width, base.width / 2);
  closeTo(zoomed.height, base.height / 2);
  closeTo(zoomed.x, (1600 - zoomed.width) / 2);
  closeTo(zoomed.y, (900 - zoomed.height) / 2);
});

test("extreme pans stay clamped and never leave empty borders", () => {
  const sourceWidth = 1600;
  const sourceHeight = 900;
  const zoom = 1.5;
  const topLeft = menuPhotoCropRect({ panX: -50, panY: -50, sourceHeight, sourceWidth, zoom });
  const bottomRight = menuPhotoCropRect({ panX: 50, panY: 50, sourceHeight, sourceWidth, zoom });
  assert.equal(topLeft.x, 0);
  assert.equal(topLeft.y, 0);
  closeTo(bottomRight.x + bottomRight.width, sourceWidth);
  closeTo(bottomRight.y + bottomRight.height, sourceHeight);
  for (const rect of [topLeft, bottomRight]) {
    assert.ok(rect.x >= 0 && rect.y >= 0);
    assert.ok(rect.x + rect.width <= sourceWidth + 1e-9);
    assert.ok(rect.y + rect.height <= sourceHeight + 1e-9);
  }
});

test("the aspect can be overridden per frame", () => {
  const rect = menuPhotoCropRect({ aspect: 4 / 3, panX: 0, panY: 0, sourceHeight: 900, sourceWidth: 1600, zoom: 1 });
  closeTo(rect.height, 900);
  closeTo(rect.width, 1200);
  closeTo(rect.x, 200);
  assert.equal(rect.y, 0);
  closeTo(rect.width / rect.height, 4 / 3);
});

test("invalid source sizes and aspects fall back to a safe one-pixel frame", () => {
  const rect = menuPhotoCropRect({ aspect: -1, panX: 0, panY: 0, sourceHeight: 0, sourceWidth: 0, zoom: 1 });
  closeTo(rect.width, 1);
  closeTo(rect.height, 1 / MENU_PHOTO_CARD_ASPECT);
  assert.equal(rect.x, 0);
  closeTo(rect.y, (1 - rect.height) / 2);
});
