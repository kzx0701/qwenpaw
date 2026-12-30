// [NEWDEE] Detect whether the chat composer's slash-command suggestion menu
// or @-mention listbox popup is currently open and visible in the DOM so
// capture-phase Enter-to-enqueue yields to menu item selection.

function isElementVisible(el: HTMLElement): boolean {
  if (el.hidden) return false;
  for (let cur: HTMLElement | null = el; cur; cur = cur.parentElement) {
    const className = typeof cur.className === "string" ? cur.className : "";
    if (
      className.includes("-dropdown-hidden") ||
      className.includes("-popover-hidden") ||
      className.includes("slide-up-leave") ||
      className.includes("zoom-big-leave")
    ) {
      return false;
    }
    const style = cur.ownerDocument.defaultView?.getComputedStyle(cur);
    if (
      cur.style.display === "none" ||
      cur.style.visibility === "hidden" ||
      style?.display === "none" ||
      style?.visibility === "hidden"
    ) {
      return false;
    }
  }
  return true;
}

export function isComposerPopupOpen(doc: Document = document): boolean {
  // 1. Slash-command suggestion dropdown (@ant-design/x Suggestion / Cascader)
  const suggestionDropdowns = doc.querySelectorAll<HTMLElement>(
    ".qwenpaw-suggestion, .qwenpaw-cascader-dropdown, .ant-cascader-dropdown",
  );
  for (const dropdown of suggestionDropdowns) {
    if (
      isElementVisible(dropdown) &&
      dropdown.querySelector(
        '.qwenpaw-cascader-menu, .ant-cascader-menu, [role="menuitem"], [role="menuitemcheckbox"]',
      )
    ) {
      return true;
    }
  }

  // 2. @-mention file/folder popover listbox (@agentscope-ai/chat useMentions)
  const mentionListboxes = doc.querySelectorAll<HTMLElement>(
    '[class*="mention"][class*="popover"] [role="listbox"], [class*="mention"][role="listbox"]',
  );
  for (const listbox of mentionListboxes) {
    if (isElementVisible(listbox)) {
      return true;
    }
  }

  return false;
}
