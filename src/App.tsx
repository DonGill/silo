import { FormEvent, KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  createMemory,
  deleteMemory,
  getHealth,
  listMemories,
  listModels,
  streamChat,
  supersedeMemory,
} from "./api";
import {
  loadConversations,
  loadSettings,
  saveConversations,
  saveSettings,
} from "./storage";
import type { Conversation, Memory, MemoryKind, Message, Settings } from "./types";

function createConversation(): Conversation {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    title: "New conversation",
    messages: [],
    createdAt: now,
    updatedAt: now,
  };
}

export default function App() {
  const [conversations, setConversations] = useState(loadConversations);
  const [activeId, setActiveId] = useState(() => conversations[0]?.id ?? "");
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [models, setModels] = useState<string[]>([]);
  const [draft, setDraft] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showMemories, setShowMemories] = useState(false);
  const [memories, setMemories] = useState<Memory[]>([]);
  const [memoryDraft, setMemoryDraft] = useState("");
  const [memoryKind, setMemoryKind] = useState<MemoryKind>("fact");
  const [editingMemoryId, setEditingMemoryId] = useState("");
  const [memoryError, setMemoryError] = useState("");
  const [status, setStatus] = useState("Connecting...");
  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const active = useMemo(
    () => conversations.find((conversation) => conversation.id === activeId),
    [activeId, conversations],
  );

  useEffect(() => saveConversations(conversations), [conversations]);
  useEffect(() => saveSettings(settings), [settings]);
  useEffect(() => bottomRef.current?.scrollIntoView({ behavior: "smooth" }), [
    active?.messages,
  ]);

  useEffect(() => {
    Promise.all([getHealth(), listModels()])
      .then(([health, availableModels]) => {
        setModels(availableModels);
        setSettings((current) => ({
          ...current,
          model: current.model || availableModels[0] || "",
        }));
        if (health.apiVersion !== 2) {
          setStatus("Restart Silo server");
          setMemoryError(
            "The Silo backend is out of date. Stop the running server and restart `npm.cmd run dev`.",
          );
        } else if (!health.memoryConnected) {
          setStatus("Memory service offline");
          setMemoryError("The local memory service did not start.");
        } else {
          setStatus(availableModels.length ? "Local model ready" : "No model loaded");
        }
      })
      .catch(() => setStatus("llama.cpp offline"));
    void refreshMemories();
  }, []);

  async function refreshMemories() {
    try {
      setMemories(await listMemories());
      setMemoryError("");
    } catch (error) {
      setMemoryError(error instanceof Error ? error.message : String(error));
    }
  }

  async function openMemories() {
    setShowMemories(true);
    await refreshMemories();
  }

  function newConversation() {
    const conversation = createConversation();
    setConversations((current) => [conversation, ...current]);
    setActiveId(conversation.id);
    setDraft("");
  }

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    const text = draft.trim();
    if (!text || isStreaming || !settings.model) return;

    let conversation = active;
    if (!conversation) {
      conversation = createConversation();
      setConversations((current) => [conversation!, ...current]);
      setActiveId(conversation.id);
    }

    const userMessage: Message = {
      id: crypto.randomUUID(),
      role: "user",
      content: text,
      createdAt: new Date().toISOString(),
    };
    const assistantMessage: Message = {
      id: crypto.randomUUID(),
      role: "assistant",
      content: "",
      createdAt: new Date().toISOString(),
    };
    const requestMessages = [...conversation.messages, userMessage];
    const nextTitle =
      conversation.messages.length === 0 ? text.slice(0, 48) : conversation.title;

    setDraft("");
    setIsStreaming(true);
    setConversations((current) =>
      current.map((item) =>
        item.id === conversation!.id
          ? {
              ...item,
              title: nextTitle,
              messages: [...requestMessages, assistantMessage],
              updatedAt: new Date().toISOString(),
            }
          : item,
      ),
    );

    const controller = new AbortController();
    abortRef.current = controller;
    try {
      await streamChat(
        requestMessages,
        settings,
        (token) => {
          setConversations((current) =>
            current.map((item) =>
              item.id === conversation!.id
                ? {
                    ...item,
                    messages: item.messages.map((message) =>
                      message.id === assistantMessage.id
                        ? { ...message, content: message.content + token }
                        : message,
                    ),
                  }
                : item,
            ),
          );
        },
        (retrievedMemories) => {
          setConversations((current) =>
            current.map((item) =>
              item.id === conversation!.id
                ? {
                    ...item,
                    messages: item.messages.map((message) =>
                      message.id === assistantMessage.id
                        ? { ...message, memories: retrievedMemories }
                        : message,
                    ),
                  }
                : item,
            ),
          );
        },
        controller.signal,
      );
    } catch (error) {
      if (!controller.signal.aborted) {
        const message = error instanceof Error ? error.message : String(error);
        setConversations((current) =>
          current.map((item) =>
            item.id === conversation!.id
              ? {
                  ...item,
                  messages: item.messages.map((entry) =>
                    entry.id === assistantMessage.id
                      ? { ...entry, content: `Could not generate a response: ${message}` }
                      : entry,
                  ),
                }
              : item,
          ),
        );
      }
    } finally {
      abortRef.current = null;
      setIsStreaming(false);
    }
  }

  function handleDraftKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void submit();
    }
  }

  function deleteConversation(id: string) {
    setConversations((current) => current.filter((item) => item.id !== id));
    if (id === activeId) {
      setActiveId(conversations.find((item) => item.id !== id)?.id ?? "");
    }
  }

  async function rememberMessage(message: Message) {
    if (!active) return;
    try {
      const memory = await createMemory({
        content: message.content,
        kind: "fact",
        source_type: "chat",
        source_id: message.id,
        conversation_id: active.id,
      });
      setMemories((current) => [memory, ...current]);
      setMemoryError("");
    } catch (error) {
      setMemoryError(error instanceof Error ? error.message : String(error));
      setShowMemories(true);
    }
  }

  async function saveMemory(event: FormEvent) {
    event.preventDefault();
    const content = memoryDraft.trim();
    if (!content) return;
    try {
      const memory = editingMemoryId
        ? await supersedeMemory(editingMemoryId, { content, kind: memoryKind })
        : await createMemory({
            content,
            kind: memoryKind,
            source_type: "manual",
          });
      setMemories((current) => [
        memory,
        ...current.filter((item) => item.memory_id !== editingMemoryId),
      ]);
      setMemoryDraft("");
      setEditingMemoryId("");
      setMemoryKind("fact");
      setMemoryError("");
    } catch (error) {
      setMemoryError(error instanceof Error ? error.message : String(error));
    }
  }

  function beginCorrection(memory: Memory) {
    setEditingMemoryId(memory.memory_id);
    setMemoryDraft(memory.content);
    setMemoryKind(memory.kind);
  }

  async function removeMemory(memoryId: string) {
    try {
      await deleteMemory(memoryId);
      await refreshMemories();
    } catch (error) {
      setMemoryError(error instanceof Error ? error.message : String(error));
    }
  }

  return (
    <main className="shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">S</div>
          <div>
            <strong>Silo</strong>
            <span>Local companion</span>
          </div>
        </div>

        <button className="new-chat" onClick={newConversation}>
          <span>+</span> New conversation
        </button>

        <nav className="conversation-list" aria-label="Conversations">
          {conversations.map((conversation) => (
            <div
              className={`conversation-row ${conversation.id === activeId ? "active" : ""}`}
              key={conversation.id}
            >
              <button onClick={() => setActiveId(conversation.id)}>
                {conversation.title}
              </button>
              <button
                className="delete"
                aria-label={`Delete ${conversation.title}`}
                onClick={() => deleteConversation(conversation.id)}
              >
                Delete
              </button>
            </div>
          ))}
        </nav>

        <div className="sidebar-footer">
          <div>
            <button onClick={() => void openMemories()}>Memories</button>
            <button onClick={() => setShowSettings(true)}>Settings</button>
          </div>
          <span className={status === "Local model ready" ? "online" : ""}>{status}</span>
        </div>
      </aside>

      <section className="chat">
        <header>
          <div>
            <p className="eyebrow">PRIVATE / ON DEVICE</p>
            <h1>{active?.title ?? "What are we thinking about?"}</h1>
          </div>
          <button className="settings-button" onClick={() => setShowSettings(true)}>
            {settings.model || "Choose model"}
          </button>
        </header>

        <div className="messages">
          {!active?.messages.length ? (
            <div className="empty-state">
              <div className="orb" />
              <h2>A quiet place to think.</h2>
              <p>
                Chat with your local model. Conversations stay in this browser and
                requests go only to your llama.cpp server.
              </p>
              <div className="future-tools">
                <span>Memory-ready</span>
                <span>Reminders-ready</span>
                <span>Local-first</span>
              </div>
            </div>
          ) : (
            active.messages.map((message) => (
              <article className={`message ${message.role}`} key={message.id}>
                <div className="message-label">
                  {message.role === "user" ? "You" : "Silo"}
                </div>
                <div className="message-content">
                  {message.content || <span className="typing">Thinking</span>}
                  {message.role === "user" && message.content && (
                    <button
                      className="remember-button"
                      disabled={memories.some(
                        (memory) => memory.source_id === message.id,
                      )}
                      onClick={() => void rememberMessage(message)}
                    >
                      {memories.some((memory) => memory.source_id === message.id)
                        ? "Remembered"
                        : "Remember this"}
                    </button>
                  )}
                  {message.role === "assistant" &&
                    message.memories &&
                    message.memories.length > 0 && (
                      <div className="memory-citations">
                        <span>Used local memory</span>
                        {message.memories.map((memory) => (
                          <button
                            key={memory.memory_id}
                            title={memory.content}
                            onClick={() => void openMemories()}
                          >
                            {memory.kind}: {memory.content}
                          </button>
                        ))}
                      </div>
                    )}
                </div>
              </article>
            ))
          )}
          <div ref={bottomRef} />
        </div>

        <form className="composer" onSubmit={submit}>
          <textarea
            aria-label="Message"
            placeholder={
              settings.model ? "Message Silo..." : "Start llama.cpp to begin..."
            }
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={handleDraftKeyDown}
            disabled={!settings.model}
            rows={1}
          />
          {isStreaming ? (
            <button
              className="send stop"
              type="button"
              aria-label="Stop generating"
              onClick={() => abortRef.current?.abort()}
            >
              Stop
            </button>
          ) : (
            <button
              className="send"
              type="submit"
              disabled={!draft.trim() || !settings.model}
              aria-label="Send message"
            >
              Send
            </button>
          )}
          <p>Enter to send / Shift + Enter for a new line</p>
        </form>
      </section>

      {showSettings && (
        <div className="modal-backdrop" onMouseDown={() => setShowSettings(false)}>
          <section className="modal" onMouseDown={(event) => event.stopPropagation()}>
            <div className="modal-heading">
              <div>
                <p className="eyebrow">RUNTIME</p>
                <h2>Chat settings</h2>
              </div>
              <button onClick={() => setShowSettings(false)}>Close</button>
            </div>

            <label>
              Model
              <select
                value={settings.model}
                onChange={(event) =>
                  setSettings({ ...settings, model: event.target.value })
                }
              >
                {!models.length && <option value="">No models found</option>}
                {models.map((model) => (
                  <option key={model} value={model}>
                    {model}
                  </option>
                ))}
              </select>
            </label>

            <label>
              System prompt
              <textarea
                rows={7}
                value={settings.systemPrompt}
                onChange={(event) =>
                  setSettings({ ...settings, systemPrompt: event.target.value })
                }
              />
            </label>

            <label>
              <span className="temperature-label">
                Temperature <strong>{settings.temperature.toFixed(1)}</strong>
              </span>
              <input
                type="range"
                min="0"
                max="2"
                step="0.1"
                value={settings.temperature}
                onChange={(event) =>
                  setSettings({
                    ...settings,
                    temperature: Number(event.target.value),
                  })
                }
              />
            </label>

            <button className="done" onClick={() => setShowSettings(false)}>
              Done
            </button>
          </section>
        </div>
      )}

      {showMemories && (
        <div className="modal-backdrop" onMouseDown={() => setShowMemories(false)}>
          <section
            className="modal memory-modal"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="modal-heading">
              <div>
                <p className="eyebrow">LOCAL LEDGER</p>
                <h2>Memories</h2>
              </div>
              <button onClick={() => setShowMemories(false)}>Close</button>
            </div>

            <form className="memory-form" onSubmit={saveMemory}>
              <select
                aria-label="Memory kind"
                value={memoryKind}
                onChange={(event) => setMemoryKind(event.target.value as MemoryKind)}
              >
                <option value="fact">Fact</option>
                <option value="preference">Preference</option>
                <option value="event">Event</option>
                <option value="relationship">Relationship</option>
                <option value="instruction">Instruction</option>
              </select>
              <textarea
                rows={3}
                placeholder="Add something Silo should remember..."
                value={memoryDraft}
                onChange={(event) => setMemoryDraft(event.target.value)}
              />
              <div className="memory-form-actions">
                {editingMemoryId && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingMemoryId("");
                      setMemoryDraft("");
                    }}
                  >
                    Cancel correction
                  </button>
                )}
                <button className="done" type="submit" disabled={!memoryDraft.trim()}>
                  {editingMemoryId ? "Save correction" : "Add memory"}
                </button>
              </div>
            </form>

            {memoryError && <p className="memory-error">{memoryError}</p>}

            <div className="memory-list">
              {memories.length === 0 && !memoryError ? (
                <p className="no-memories">No memories yet.</p>
              ) : (
                memories.map((memory) => (
                  <article className="memory-card" key={memory.memory_id}>
                    <div>
                      <span>{memory.kind}</span>
                      <time>{new Date(memory.created_at).toLocaleString()}</time>
                    </div>
                    <p>{memory.content}</p>
                    <small>
                      Source: {memory.source_type}
                      {memory.conversation_id ? " / conversation" : ""}
                    </small>
                    <footer>
                      <button onClick={() => beginCorrection(memory)}>Correct</button>
                      <button onClick={() => void removeMemory(memory.memory_id)}>
                        Delete
                      </button>
                    </footer>
                  </article>
                ))
              )}
            </div>
          </section>
        </div>
      )}
    </main>
  );
}
