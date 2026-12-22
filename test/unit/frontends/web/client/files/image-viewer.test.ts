import { afterEach, describe, expect, test } from "bun:test";
import {
  closeImage,
  imageStepOfKey,
  shownImages,
  showImage,
  stepImage,
  subscribeImage,
} from "../../../../../../src/frontends/web/client/files/image-viewer.ts";

const images = [
  { path: "a.png", name: "a.png" },
  { path: "b.png", name: "b.png" },
  { path: "c.png", name: "c.png" },
];

afterEach(closeImage);

describe("the image viewer", () => {
  test("shows the tapped image of its message, with its place in the list", () => {
    showImage(images, 1);
    expect(shownImages()).toEqual({ image: { path: "b.png", name: "b.png" }, index: 1, count: 3 });
  });

  test("a step forward and a step back move between the images of the message", () => {
    showImage(images, 1);
    stepImage(1);
    expect(shownImages()?.image).toEqual(images[2]);
    stepImage(-1);
    stepImage(-1);
    expect(shownImages()?.image).toEqual(images[0]);
  });

  test("a step past the first or the last image keeps the image", () => {
    showImage(images, 2);
    stepImage(1);
    expect(shownImages()?.index).toBe(2);
    showImage(images, 0);
    stepImage(-1);
    expect(shownImages()?.index).toBe(0);
  });

  test("a step with no image open does nothing", () => {
    stepImage(1);
    expect(shownImages()).toBeNull();
  });
});

describe("imageStepOfKey", () => {
  const press = { altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, defaultPrevented: false };
  const place = { inTextField: false, onTop: true };

  test("the right arrow steps forward, and the left arrow steps back", () => {
    expect(imageStepOfKey({ ...press, key: "ArrowRight" }, place)).toBe(1);
    expect(imageStepOfKey({ ...press, key: "ArrowLeft" }, place)).toBe(-1);
  });

  test("another key, or an arrow with a modifier, does not step", () => {
    expect(imageStepOfKey({ ...press, key: "ArrowUp" }, place)).toBeNull();
    expect(imageStepOfKey({ ...press, key: "ArrowRight", altKey: true }, place)).toBeNull();
  });

  test("an arrow in a text field, or under another dialog, does not step", () => {
    expect(imageStepOfKey({ ...press, key: "ArrowRight" }, { ...place, inTextField: true })).toBeNull();
    expect(imageStepOfKey({ ...press, key: "ArrowRight" }, { ...place, onTop: false })).toBeNull();
    expect(imageStepOfKey({ ...press, key: "ArrowRight", defaultPrevented: true }, place)).toBeNull();
  });
});

describe("subscribeImage", () => {
  test("tells a listener of each change, until it stops", () => {
    let calls = 0;
    const stop = subscribeImage(() => (calls += 1));
    showImage(images, 0);
    stepImage(1);
    stop();
    closeImage();
    expect(calls).toBe(2);
  });
});
