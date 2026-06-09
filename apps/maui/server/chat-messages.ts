export type ChatMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

export type RetrievedMemory = {
  memory_id: string;
  content: string;
  kind: string;
  source_type: string;
  source_id: string;
  conversation_id: string;
  created_at: string;
  distance: number;
};

export function addMemoryContext(
  messages: ChatMessage[],
  memories: RetrievedMemory[],
): ChatMessage[] {
  if (memories.length === 0) return messages;
  const context = memories
    .map(
      (memory, index) =>
        `[Memory ${index + 1}; id=${memory.memory_id}; kind=${memory.kind}]\n${memory.content}`,
    )
    .join("\n\n");
  const memoryInstruction =
    "The following are user-controlled memories retrieved from the local Silo ledger. " +
    "Use them only when relevant. Prefer newer explicit user statements if they conflict. " +
    `Do not claim a memory is current when the conversation contradicts it.\n\n${context}`;

  if (messages[0]?.role === "system") {
    return [
      {
        role: "system",
        content: `${messages[0].content}\n\n${memoryInstruction}`,
      },
      ...messages.slice(1),
    ];
  }

  return [{ role: "system", content: memoryInstruction }, ...messages];
}

export function normalizeSystemMessages(messages: ChatMessage[]): ChatMessage[] {
  const systemMessages = messages.filter((message) => message.role === "system");
  if (
    systemMessages.length === 0 ||
    (systemMessages.length === 1 && messages[0]?.role === "system")
  ) {
    return messages;
  }

  return [
    {
      role: "system",
      content: systemMessages.map((message) => message.content).join("\n\n"),
    },
    ...messages.filter((message) => message.role !== "system"),
  ];
}
