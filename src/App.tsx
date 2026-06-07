import { FormEvent, KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import { listModels, streamChat } from "./api";
import {
  loadConversations,
  loadSettings,
  saveConversations,
  saveSettings,
} from "./storage";
import type { Conversation, Message, Settings } from "./types";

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
    listModels()
      .then((availableModels) => {
        setModels(availableModels);
        setSettings((current) => ({
          ...current,
          model: current.model || availableModels[0] || "",
        }));
        setStatus(availableModels.length ? "Local model ready" : "No model loaded");
      })
      .catch(() => setStatus("llama.cpp offline"));
  }, []);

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
                ×
              </button>
            </div>
          ))}
        </nav>

        <div className="sidebar-footer">
          <button onClick={() => setShowSettings(true)}>Settings</button>
          <span className={status === "Local model ready" ? "online" : ""}>{status}</span>
        </div>
      </aside>

      <section className="chat">
        <header>
          <div>
            <p className="eyebrow">PRIVATE · ON DEVICE</p>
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
              ■
            </button>
          ) : (
            <button
              className="send"
              type="submit"
              disabled={!draft.trim() || !settings.model}
              aria-label="Send message"
            >
              ↑
            </button>
          )}
          <p>Enter to send · Shift + Enter for a new line</p>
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
              <button onClick={() => setShowSettings(false)}>×</button>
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
    </main>
  );
}
