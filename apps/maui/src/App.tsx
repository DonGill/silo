import {
  FormEvent,
  KeyboardEvent,
  ReactElement,
  ReactNode,
  isValidElement,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import ReactMarkdown from "react-markdown";
import highlight from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import cpp from "highlight.js/lib/languages/cpp";
import csharp from "highlight.js/lib/languages/csharp";
import css from "highlight.js/lib/languages/css";
import go from "highlight.js/lib/languages/go";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import markdown from "highlight.js/lib/languages/markdown";
import powershell from "highlight.js/lib/languages/powershell";
import python from "highlight.js/lib/languages/python";
import rust from "highlight.js/lib/languages/rust";
import sql from "highlight.js/lib/languages/sql";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import remarkGfm from "remark-gfm";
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

const markdownLanguages = {
  bash,
  cpp,
  csharp,
  css,
  go,
  java,
  javascript,
  json,
  markdown,
  powershell,
  python,
  rust,
  sql,
  typescript,
  xml,
};

for (const [name, language] of Object.entries(markdownLanguages)) {
  highlight.registerLanguage(name, language);
}

const markdownLanguageAliases: Record<string, string> = {
  "c#": "csharp",
  cs: "csharp",
  html: "xml",
  js: "javascript",
  jsx: "javascript",
  ps1: "powershell",
  sh: "bash",
  svg: "xml",
  ts: "typescript",
  tsx: "typescript",
};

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
  const [modelStatus, setModelStatus] = useState("Connecting...");
  const [contextWindow, setContextWindow] = useState(0);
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
    let cancelled = false;

    async function refreshRuntime() {
      const [healthResult, modelsResult] = await Promise.allSettled([
        getHealth(),
        listModels(),
      ]);
      if (cancelled) return;

      const health =
        healthResult.status === "fulfilled" ? healthResult.value : undefined;
      const availableModels =
        modelsResult.status === "fulfilled" ? modelsResult.value : [];

      setModels(availableModels);
      if (health?.contextWindow) setContextWindow(health.contextWindow);
      setSettings((current) => ({
        ...current,
        model: availableModels.includes(current.model)
          ? current.model
          : availableModels[0] || "",
      }));

      if (!health?.connected) {
        setModelStatus("llama.cpp offline");
      } else if (health.apiVersion !== 2) {
        setModelStatus("Restart Maui server");
        setMemoryError(
          "The Maui backend is out of date. Stop the running server and restart `npm.cmd run dev`.",
        );
      } else if (!availableModels.length) {
        setModelStatus("No model loaded");
      } else {
        setModelStatus("Local model ready");
      }

      if (health && !health.memoryConnected) {
        setMemoryError("The local memory service did not start.");
      }
    }

    void refreshRuntime();
    const runtimeTimer = window.setInterval(() => void refreshRuntime(), 5_000);
    void refreshMemories();

    return () => {
      cancelled = true;
      window.clearInterval(runtimeTimer);
    };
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
    let activeContextWindow = contextWindow;
    let thinkingStartedAt = 0;
    let thinkingDurationRecorded = false;

    function updateAssistant(
      update: (message: Message) => Message,
    ) {
      setConversations((current) =>
        current.map((item) =>
          item.id === conversation!.id
            ? {
                ...item,
                messages: item.messages.map((message) =>
                  message.id === assistantMessage.id ? update(message) : message,
                ),
              }
            : item,
        ),
      );
    }

    function finishThinking() {
      if (!thinkingStartedAt || thinkingDurationRecorded) return;
      thinkingDurationRecorded = true;
      const thinkingDurationMs = performance.now() - thinkingStartedAt;
      updateAssistant((message) => ({ ...message, thinkingDurationMs }));
    }

    try {
      await streamChat(
        requestMessages,
        settings,
        {
          onToken: (token) => {
            finishThinking();
            updateAssistant((message) => ({
              ...message,
              content: message.content + token,
            }));
          },
          onReasoning: (token) => {
            if (!thinkingStartedAt) thinkingStartedAt = performance.now();
            updateAssistant((message) => ({
              ...message,
              reasoning: (message.reasoning ?? "") + token,
            }));
          },
          onMemories: (retrievedMemories) => {
            updateAssistant((message) => ({
              ...message,
              memories: retrievedMemories,
            }));
          },
          onMetrics: (metrics) => {
            updateAssistant((message) => ({
              ...message,
              metrics: { ...metrics, contextWindow: activeContextWindow },
            }));
          },
          onContextWindow: (runtimeContextWindow) => {
            activeContextWindow = runtimeContextWindow;
            setContextWindow(runtimeContextWindow);
          },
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
      finishThinking();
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
          <div className="brand-mark">M</div>
          <div>
            <strong>Maui</strong>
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
          <button onClick={() => void openMemories()}>Memories</button>
        </div>
      </aside>

      <section className="chat">
        <header>
          <div>
            <p className="eyebrow">PRIVATE / ON DEVICE</p>
            <h1>{active?.title ?? "What are we thinking about?"}</h1>
          </div>
          <button
            className={`settings-button ${
              modelStatus === "Local model ready" ? "online" : ""
            }`}
            title={
              modelStatus === "Local model ready"
                ? `Using ${settings.model}`
                : modelStatus
            }
            onClick={() => setShowSettings(true)}
          >
            <span className="model-status-dot" aria-hidden="true" />
            <span className="model-button-copy">
              <strong>
                {modelStatus === "Local model ready" && settings.model
                  ? settings.model
                  : modelStatus}
              </strong>
              <small>
                {modelStatus === "Local model ready"
                  ? "Local model ready"
                  : modelStatus === "No model loaded"
                    ? "llama.cpp connected"
                    : "Open model settings"}
              </small>
            </span>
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
            active.messages.map((message, index) => (
              <article className={`message ${message.role}`} key={message.id}>
                <div className="message-label">
                  {message.role === "user" ? "You" : "Maui"}
                </div>
                <div className="message-content">
                  {message.role === "assistant" && (
                    <ThinkingPanel
                      reasoning={message.reasoning ?? ""}
                      isThinking={
                        isStreaming &&
                        index === active.messages.length - 1 &&
                        message.thinkingDurationMs === undefined
                      }
                      durationMs={message.thinkingDurationMs}
                    />
                  )}
                  {message.content ? (
                    message.role === "assistant" ? (
                      <MarkdownResponse content={message.content} />
                    ) : (
                      message.content
                    )
                  ) : message.role === "assistant" && !message.reasoning ? (
                    <span className="typing">Thinking</span>
                  ) : null}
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
                  {message.role === "assistant" && message.metrics && (
                    <TurnMetrics metrics={message.metrics} />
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
              settings.model ? "Message Maui..." : "Start llama.cpp to begin..."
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
                placeholder="Add something Maui should remember..."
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

function MarkdownResponse({ content }: { content: string }) {
  return (
    <div className="markdown-response">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ children, ...props }) => (
            <a {...props} target="_blank" rel="noreferrer">
              {children}
            </a>
          ),
          code: ({ className, children, ...props }) => (
            <code className={className} {...props}>
              {children}
            </code>
          ),
          pre: ({ children }) => <MarkdownCodeBlock>{children}</MarkdownCodeBlock>,
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}

function MarkdownCodeBlock({ children }: { children?: ReactNode }) {
  const [copied, setCopied] = useState(false);
  const codeElement = getCodeElement(children);
  const language =
    codeElement?.props.className?.match(/(?:language-|lang-)([\w#+.-]+)/)?.[1] ??
    "code";
  const code = String(codeElement?.props.children ?? "").replace(/\n$/, "");
  const highlightLanguage = markdownLanguageAliases[language] ?? language;
  const highlightedCode = highlight.getLanguage(highlightLanguage)
    ? highlight.highlight(code, { language: highlightLanguage }).value
    : undefined;

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1_500);
    } catch {
      // Clipboard access may be unavailable outside a secure local context.
    }
  }

  return (
    <div className="code-block">
      <div className="code-block-header">
        <span>{language}</span>
        <button type="button" onClick={() => void copyCode()}>
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre>
        {highlightedCode ? (
          <code
            className={`hljs language-${language}`}
            dangerouslySetInnerHTML={{ __html: highlightedCode }}
          />
        ) : (
          children
        )}
      </pre>
    </div>
  );
}

function getCodeElement(
  children: ReactNode,
): ReactElement<{ className?: string; children?: ReactNode }> | undefined {
  if (!isValidElement<{ className?: string; children?: ReactNode }>(children)) {
    return undefined;
  }
  return children;
}

function ThinkingPanel({
  reasoning,
  isThinking,
  durationMs,
}: {
  reasoning: string;
  isThinking: boolean;
  durationMs?: number;
}) {
  const [open, setOpen] = useState(isThinking);

  useEffect(() => {
    setOpen(isThinking);
  }, [isThinking]);

  if (!reasoning) return null;

  return (
    <details
      className="thinking-panel"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        <span>{isThinking ? "Thinking" : `Thought for ${formatDuration(durationMs)}`}</span>
        {isThinking && <span className="thinking-live">Live</span>}
      </summary>
      <div>{reasoning}</div>
    </details>
  );
}

function TurnMetrics({ metrics }: { metrics: NonNullable<Message["metrics"]> }) {
  const hasContextWindow = metrics.contextWindow > 0;
  const contextPercent = hasContextWindow
    ? Math.min(100, (metrics.totalTokens / metrics.contextWindow) * 100)
    : 0;
  const contextLevel =
    contextPercent >= 90 ? "high" : contextPercent >= 66 ? "medium" : "low";

  return (
    <div className="turn-summary">
      {hasContextWindow && (
        <div
          className={`context-meter ${contextLevel}`}
          title={`${metrics.totalTokens.toLocaleString()} of ${metrics.contextWindow.toLocaleString()} context tokens`}
        >
          <div className="context-meter-label">
            <span>Context</span>
            <strong>
              {contextPercent.toFixed(1)}% of {formatContextWindow(metrics.contextWindow)}
            </strong>
          </div>
          <div className="context-track" aria-hidden="true">
            <i style={{ width: `${contextPercent}%` }} />
          </div>
        </div>
      )}

      <div className="turn-metrics">
        <details className="metric-detail">
          <summary aria-label="Prompt processing metrics" title="Prompt processing">
            <BookIcon />
          </summary>
          <div className="metric-popover">
            <strong>Reading</strong>
            <span>{metrics.promptTokens.toLocaleString()} prompt tokens</span>
            <span>{formatDuration(metrics.promptMs)} processing time</span>
            <span>{metrics.promptTokensPerSecond.toFixed(1)} tokens/s</span>
          </div>
        </details>

        <details className="metric-detail">
          <summary aria-label="Generation metrics" title="Generation">
            <SparkIcon />
          </summary>
          <div className="metric-popover">
            <strong>Generation</strong>
            <span>{metrics.generatedTokens.toLocaleString()} generated tokens</span>
            <span>{formatDuration(metrics.generationMs)} generation time</span>
            <span>{metrics.generationTokensPerSecond.toFixed(1)} tokens/s</span>
          </div>
        </details>
      </div>
    </div>
  );
}

function BookIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 5.5c2.8-.7 5.2-.1 8 1.7v12c-2.8-1.8-5.2-2.4-8-1.7v-12Zm16 0c-2.8-.7-5.2-.1-8 1.7v12c2.8-1.8 5.2-2.4 8-1.7v-12Z" />
    </svg>
  );
}

function SparkIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="m13 2-1.7 6.3L5 10l6.3 1.7L13 18l1.7-6.3L21 10l-6.3-1.7L13 2ZM6 15l-.7 2.3L3 18l2.3.7L6 21l.7-2.3L9 18l-2.3-.7L6 15Z" />
    </svg>
  );
}

function formatDuration(milliseconds?: number): string {
  if (milliseconds === undefined) return "0s";
  const seconds = milliseconds / 1000;
  if (seconds < 1) return `${Math.round(milliseconds)}ms`;
  return `${seconds.toFixed(seconds < 10 ? 2 : 1)}s`;
}

function formatContextWindow(tokens: number): string {
  if (tokens >= 1000 && tokens % 1000 === 0) return `${tokens / 1000}K`;
  return `${tokens.toLocaleString()} tokens`;
}
