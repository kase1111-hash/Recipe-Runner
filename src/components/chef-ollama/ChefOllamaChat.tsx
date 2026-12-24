import { useState, useRef, useEffect } from 'react';
import { Button } from '../common';
import { readingsForChef } from '../probes';
import { useCookWatch, useProbes } from '../../contexts';
import {
  addAdviceToNotes,
  chatWithChef,
  executeQuickAction,
  saveAsNewVersion,
  testOllamaConnection,
  type ChatResult,
} from '../../services/chefOllama';
import type { Recipe, ChefOllamaMessage, QuickAction } from '../../types';

interface ChefOllamaChatProps {
  recipe: Recipe;
  currentStepIndex: number;
  checkedIngredients: string[];
  initialMessage?: string;
  onNotesChange: (notes: string) => void;
  onClose: () => void;
}

interface Message {
  role: 'user' | 'assistant';
  content: string;
  actions?: ChatResult['suggestedActions'];
}

const QUICK_ACTIONS: { action: QuickAction; label: string; icon: string }[] = [
  { action: 'substitution', label: 'Substitution', icon: '🔄' },
  { action: 'i_messed_up', label: 'I messed up', icon: '😰' },
  { action: 'what_should_this_look_like', label: 'What should this look like?', icon: '👁️' },
];

export function ChefOllamaChat({
  recipe,
  currentStepIndex,
  checkedIngredients,
  initialMessage,
  onNotesChange,
  onClose,
}: ChefOllamaChatProps) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [connected, setConnected] = useState<boolean | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const { watched } = useCookWatch();
  const { unit } = useProbes();

  // Check Ollama connection on mount
  useEffect(() => {
    checkConnection();
  }, []);

  // Handle initial message (e.g., from missing ingredient)
  useEffect(() => {
    if (initialMessage) {
      sendMessage(initialMessage);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialMessage]);

  // Auto-scroll to bottom
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  async function checkConnection() {
    const result = await testOllamaConnection();
    setConnected(result.connected);
  }

  async function sendMessage(content: string) {
    if (!content.trim()) return;

    const userMessage: Message = { role: 'user', content };
    setMessages((prev) => [...prev, userMessage]);
    setInput('');
    setLoading(true);

    try {
      const history: ChefOllamaMessage[] = messages.map((m) => ({
        role: m.role,
        content: m.content,
      }));

      const result = await chatWithChef(
        content,
        recipe,
        currentStepIndex,
        checkedIngredients,
        history,
        readingsForChef(watched, unit)
      );

      const assistantMessage: Message = {
        role: 'assistant',
        content: result.response,
        actions: result.suggestedActions,
      };
      setMessages((prev) => [...prev, assistantMessage]);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: 'Sorry, I encountered an error. Please try again.',
        },
      ]);
    } finally {
      setLoading(false);
    }
  }

  async function handleQuickAction(action: QuickAction) {
    setLoading(true);

    try {
      const currentStep = recipe.steps[currentStepIndex];
      const stepTitle = currentStep?.title || `Step ${currentStepIndex + 1}`;
      const result = await executeQuickAction(
        action,
        `Currently on step ${currentStepIndex + 1}: ${stepTitle}`,
        recipe,
        currentStepIndex,
        checkedIngredients,
        readingsForChef(watched, unit)
      );

      const assistantMessage: Message = {
        role: 'assistant',
        content: result.response,
        actions: result.suggestedActions,
      };
      setMessages((prev) => [...prev, assistantMessage]);
    } catch {
      setMessages((prev) => [
        ...prev,
        { role: 'assistant', content: 'Sorry, I encountered an error.' },
      ]);
    } finally {
      setLoading(false);
    }
  }

  async function handleActionClick(message: Message, actionType: string) {
    // Each piece of advice is kept once
    setMessages((prev) => prev.map((m) => (m === message ? { ...m, actions: undefined } : m)));
    let reply = 'Got it! Using this substitution just for this cook.';
    try {
      if (actionType === 'update_recipe') {
        onNotesChange(await addAdviceToNotes(recipe.id, message.content));
        reply = "Added to this recipe's notes. You'll find them on the recipe page.";
      } else if (actionType === 'save_as_variant') {
        const name = await saveAsNewVersion(recipe.id, message.content);
        reply = `Saved as "${name}" in the same cookbook, with this advice in its notes.`;
      }
    } catch {
      reply = "Sorry, that couldn't be saved. Copy the advice into the recipe's notes in the editor instead.";
    }
    setMessages((prev) => [...prev, { role: 'assistant', content: reply }]);
  }

  const currentStep = recipe.steps[currentStepIndex];

  return (
    <div
      style={{
        position: 'fixed',
        top: 0,
        right: 0,
        // Not bottom: 0, so the phone's keyboard never covers the text field
        height: '100dvh',
        width: 'min(420px, 100%)',
        paddingBottom: 'env(safe-area-inset-bottom)',
        background: 'var(--card-bg)',
        boxShadow: 'var(--card-shadow-lg)',
        display: 'flex',
        flexDirection: 'column',
        zIndex: 100,
      }}
    >
      {/* Header */}
      <header
        style={{
          padding: 'calc(0.75rem + env(safe-area-inset-top)) 1rem 0.75rem',
          borderBottom: '1px solid var(--border-primary)',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <span style={{ fontSize: '1.5rem' }}>👨‍🍳</span>
          <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>Chef Ollama</span>
          {connected !== null && (
            <span
              style={{
                width: '0.5rem',
                height: '0.5rem',
                borderRadius: '50%',
                background: connected ? 'var(--success)' : 'var(--warning)',
              }}
              title={connected ? 'Connected' : 'Using offline mode'}
            />
          )}
        </div>
        <Button variant="ghost" size="sm" onClick={onClose} aria-label="Close Chef Ollama">
          ✕
        </Button>
      </header>

      {/* Context Banner */}
      <div
        style={{
          padding: '0.75rem 1rem',
          background: 'var(--bg-tertiary)',
          fontSize: '0.75rem',
          color: 'var(--text-tertiary)',
        }}
      >
        <div>
          <strong>Recipe:</strong> {recipe.name}
        </div>
        <div>
          <strong>Step {currentStepIndex + 1}:</strong> {currentStep?.title || 'Unknown step'}
        </div>
      </div>

      {/* Messages */}
      <div
        style={{
          flex: 1,
          overflow: 'auto',
          padding: '1rem',
          display: 'flex',
          flexDirection: 'column',
          gap: '1rem',
        }}
      >
        {messages.length === 0 && (
          <div style={{ textAlign: 'center', color: 'var(--text-tertiary)', marginTop: '2rem' }}>
            <div style={{ fontSize: '2rem', marginBottom: '0.5rem' }}>👨‍🍳</div>
            <p style={{ margin: 0 }}>
              I'm here to help! Ask me about substitutions, techniques, or what to do if something
              goes wrong.
            </p>
          </div>
        )}

        {messages.map((message, index) => (
          <div
            key={index}
            style={{
              alignSelf: message.role === 'user' ? 'flex-end' : 'flex-start',
              maxWidth: '85%',
            }}
          >
            <div
              style={{
                padding: '0.75rem 1rem',
                borderRadius: '1rem',
                background: message.role === 'user' ? 'var(--accent-primary)' : 'var(--bg-tertiary)',
                color: message.role === 'user' ? 'white' : 'var(--text-primary)',
                // Keep line breaks from multi-line answers and the offline "\n\n• …" lists
                whiteSpace: 'pre-wrap',
                overflowWrap: 'break-word',
              }}
            >
              {message.content}
            </div>

            {message.actions && message.actions.length > 0 && (
              <div
                style={{
                  marginTop: '0.5rem',
                  display: 'flex',
                  gap: '0.5rem',
                  flexWrap: 'wrap',
                }}
              >
                {message.actions.map((action) => (
                  <Button
                    key={action.type}
                    variant="secondary"
                    size="sm"
                    onClick={() => handleActionClick(message, action.type)}
                  >
                    {action.label}
                  </Button>
                ))}
              </div>
            )}
          </div>
        ))}

        {loading && (
          <div
            style={{
              alignSelf: 'flex-start',
              padding: '0.75rem 1rem',
              borderRadius: '1rem',
              background: 'var(--bg-tertiary)',
              color: 'var(--text-tertiary)',
            }}
          >
            Thinking...
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Quick Actions */}
      <div
        style={{
          padding: '0.75rem 1rem',
          borderTop: '1px solid var(--border-primary)',
          display: 'flex',
          gap: '0.5rem',
          flexWrap: 'wrap',
        }}
      >
        {QUICK_ACTIONS.map(({ action, label, icon }) => (
          <Button
            key={action}
            variant="secondary"
            size="sm"
            onClick={() => handleQuickAction(action)}
            disabled={loading}
          >
            {icon} {label}
          </Button>
        ))}
      </div>

      {/* Input */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          sendMessage(input);
        }}
        style={{
          padding: '1rem',
          borderTop: '1px solid var(--border-primary)',
          display: 'flex',
          gap: '0.5rem',
        }}
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask Chef Ollama..."
          disabled={loading}
          style={{
            flex: 1,
            minWidth: 0,
            background: 'var(--input-bg)',
            color: 'var(--text-primary)',
            padding: '0.75rem 1rem',
            border: '1px solid var(--border-secondary)',
            borderRadius: '0.5rem',
            fontSize: '1rem',
            outline: 'none',
          }}
        />
        <Button type="submit" disabled={loading || !input.trim()}>
          Send
        </Button>
      </form>
    </div>
  );
}
