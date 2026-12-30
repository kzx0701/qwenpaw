import { afterEach, describe, expect, it } from "vitest";
import { isComposerPopupOpen } from "./composerPopup";

describe("isComposerPopupOpen", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("returns false when no composer popup is mounted", () => {
    expect(isComposerPopupOpen()).toBe(false);
  });

  it("returns true when a slash suggestion dropdown with menu items is visible", () => {
    document.body.innerHTML = `
      <div class="qwenpaw-suggestion qwenpaw-cascader-dropdown">
        <ul class="qwenpaw-cascader-menu">
          <li role="menuitemcheckbox" aria-checked="true">/newdee-creator</li>
        </ul>
      </div>
    `;
    expect(isComposerPopupOpen()).toBe(true);
  });

  it("returns false when the slash suggestion dropdown is hidden by class or display", () => {
    document.body.innerHTML = `
      <div class="qwenpaw-suggestion qwenpaw-cascader-dropdown qwenpaw-cascader-dropdown-hidden">
        <ul class="qwenpaw-cascader-menu">
          <li role="menuitemcheckbox">/newdee-creator</li>
        </ul>
      </div>
    `;
    expect(isComposerPopupOpen()).toBe(false);

    document.body.innerHTML = `
      <div class="qwenpaw-suggestion" style="display: none">
        <ul class="qwenpaw-cascader-menu">
          <li role="menuitemcheckbox">/newdee-creator</li>
        </ul>
      </div>
    `;
    expect(isComposerPopupOpen()).toBe(false);
  });

  it("returns false when a slash suggestion container has no menu items", () => {
    document.body.innerHTML = `<div class="qwenpaw-suggestion"></div>`;
    expect(isComposerPopupOpen()).toBe(false);
  });

  it("detects visible @-mention popovers and ignores hidden ones", () => {
    document.body.innerHTML = `
      <div class="qwenpaw-popover qwenpaw-chat-anywhere-input-mentions-popover">
        <div class="qwenpaw-chat-anywhere-input-mentions-menu" role="listbox">
          <div role="option">README.md</div>
        </div>
      </div>
    `;
    expect(isComposerPopupOpen()).toBe(true);

    document.body.innerHTML = `
      <div class="qwenpaw-popover qwenpaw-popover-hidden qwenpaw-chat-anywhere-input-mentions-popover">
        <div class="qwenpaw-chat-anywhere-input-mentions-menu" role="listbox">
          <div role="option">README.md</div>
        </div>
      </div>
    `;
    expect(isComposerPopupOpen()).toBe(false);
  });
});
