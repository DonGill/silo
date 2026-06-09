import assert from "node:assert/strict";
import test from "node:test";
import {
  addMemoryContext,
  normalizeSystemMessages,
  type RetrievedMemory,
} from "../server/chat-messages.js";

const memory: RetrievedMemory = {
  memory_id: "memory-1",
  content: "The user prefers concise answers.",
  kind: "preference",
  source_type: "manual",
  source_id: "",
  conversation_id: "",
  created_at: "2026-06-09T00:00:00Z",
  distance: 0.5,
};

test("merges memory into the leading system message", () => {
  const messages = addMemoryContext(
    [
      { role: "system", content: "You are a helpful assistant." },
      { role: "user", content: "First question" },
      { role: "assistant", content: "First answer" },
      { role: "user", content: "Follow-up question" },
    ],
    [memory],
  );

  assert.deepEqual(
    messages.map((message) => message.role),
    ["system", "user", "assistant", "user"],
  );
  assert.match(messages[0].content, /^You are a helpful assistant\./);
  assert.match(messages[0].content, /The user prefers concise answers\./);
});

test("prepends one system message when the conversation has none", () => {
  const messages = addMemoryContext(
    [{ role: "user", content: "Hello" }],
    [memory],
  );

  assert.deepEqual(
    messages.map((message) => message.role),
    ["system", "user"],
  );
  assert.match(messages[0].content, /The user prefers concise answers\./);
});

test("returns the original messages when no memories were retrieved", () => {
  const messages = [{ role: "user" as const, content: "Hello" }];

  assert.equal(addMemoryContext(messages, []), messages);
});

test("consolidates misplaced system messages at the beginning", () => {
  const messages = normalizeSystemMessages([
    { role: "system", content: "Primary instruction" },
    { role: "user", content: "First question" },
    { role: "assistant", content: "First answer" },
    { role: "system", content: "Late instruction" },
    { role: "user", content: "Follow-up question" },
  ]);

  assert.deepEqual(
    messages.map((message) => message.role),
    ["system", "user", "assistant", "user"],
  );
  assert.equal(messages[0].content, "Primary instruction\n\nLate instruction");
});
