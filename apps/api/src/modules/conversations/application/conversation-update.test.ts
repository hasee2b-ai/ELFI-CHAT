import { expect, it } from "vitest";
import { parseConversationUpdate } from "./conversation-update.js";

it.each([
  null,
  [],
  {},
  { title: "" },
  { title: " \n " },
  { title: "x".repeat(121) },
  { title: "a\u0000b" },
  { title: "a\ud800b" },
  { pinned: "true" },
  { title: "valid", ownerId: "foreign" },
])("rejects invalid or extra fields in conversation updates", (input) =>
  expect(parseConversationUpdate(input)).toBeUndefined(),
);

it("accepts Unicode by code point and a strict boolean pin state", () => {
  const title = "🦉".repeat(120);
  expect(parseConversationUpdate({ title: ` ${title} ` })).toEqual({ title });
  expect(parseConversationUpdate({ pinned: false })).toEqual({ pinned: false });
});
