import { strict as assert } from "node:assert";
import { test } from "node:test";
import { appShortcut, articleShortcut, isShortcutIgnoredFor } from "../src/lib/articleShortcuts.ts";

const key = (value: string, options: Partial<KeyboardEvent> = {}) => articleShortcut({
  key: value, repeat: false, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, ...options,
});

test("article shortcuts cover navigation, actions and scoped bulk operations", () => {
  for (const [input, expected] of [["j", "next"], ["ArrowDown", "next"], ["k", "previous"], ["ArrowUp", "previous"], ["Enter", "open"], ["o", "open"], ["v", "external"], ["m", "read"], ["s", "list"], ["b", "bookmark"], ["r", "refresh"]] as const) {
    assert.equal(key(input), expected);
  }
  assert.equal(key("A", { shiftKey: true }), "markAll");
});

test("app shortcuts cover the sidebar, going back and the help", () => {
  const app = (value: string, options: Partial<KeyboardEvent> = {}) => appShortcut({
    key: value, repeat: false, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, ...options,
  });
  assert.deepEqual(app("1"), { action: "navigate", to: "/articles" });
  assert.deepEqual(app("7"), { action: "navigate", to: "/settings" });
  assert.deepEqual(app("?", { shiftKey: true }), { action: "help" });
  assert.deepEqual(app("Escape"), { action: "back" });
  assert.equal(app("8"), null);
  assert.equal(app("1", { metaKey: true }), null);
  assert.equal(app("Escape", { repeat: true }), null);
});

test("modified keys and repeated mutations do not trigger actions", () => {
  assert.equal(key("r", { ctrlKey: true }), null);
  assert.equal(key("m", { metaKey: true }), null);
  assert.equal(key("m", { repeat: true }), null);
  assert.equal(key("A", { shiftKey: true, repeat: true }), null);
  assert.equal(key("j", { repeat: true }), "next");
});

// Stands in for an element: `closest` matches when the selector names its tag or role.
const element = (tag: string) => ({
  closest: (selector: string) => selector.split(",").some((part) => part.trim().startsWith(tag)) ? ({} as Element) : null,
});

test("typing in a field never triggers a shortcut", () => {
  for (const tag of ["input", "textarea", "select", "[contenteditable]"]) {
    assert.equal(isShortcutIgnoredFor(element(tag), "j"), true);
  }
});

test("an open menu or popover keeps its keys to itself", () => {
  assert.equal(isShortcutIgnoredFor(element("[role='menu']"), "j"), true);
  assert.equal(isShortcutIgnoredFor(element("[role='dialog']"), "1"), true);
});

test("a focused button or link keeps Enter and Space but not the other keys", () => {
  for (const tag of ["button", "a[href]"]) {
    assert.equal(isShortcutIgnoredFor(element(tag), "Enter"), true);
    assert.equal(isShortcutIgnoredFor(element(tag), " "), true);
    assert.equal(isShortcutIgnoredFor(element(tag), "j"), false);
    assert.equal(isShortcutIgnoredFor(element(tag), "m"), false);
  }
  assert.equal(isShortcutIgnoredFor(null, "Enter"), false);
});
