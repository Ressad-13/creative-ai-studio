// Unit tests for the PWA helpers and the web app manifest.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isIosDevice } from "../../src/lib/pwa.ts";

const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const IPAD_DESKTOP_MODE =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
const PIXEL =
  "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";

describe("isIosDevice", () => {
  it("recognises iPhone and iPad", () => {
    assert.equal(isIosDevice(IPHONE, 5), true);
    assert.equal(isIosDevice(IPAD_DESKTOP_MODE, 5), true);
  });
  it("leaves out a Mac without touch screen and Android", () => {
    assert.equal(isIosDevice(IPAD_DESKTOP_MODE, 0), false);
    assert.equal(isIosDevice(PIXEL, 5), false);
  });
});
