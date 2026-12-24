import { afterEach, describe, expect, it, vi } from 'vitest';
import { ollamaUrl } from './ollama';

function openedAt(hostname: string) {
  vi.stubGlobal('location', { hostname });
}

describe('ollamaUrl', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('talks to Ollama directly on the computer itself', () => {
    openedAt('localhost');
    expect(ollamaUrl('http://localhost:11434', 'chat')).toBe('http://localhost:11434/api/chat');
  });

  it('goes through the kitchen server on a phone, where localhost is the phone', () => {
    openedAt('192.168.1.20');
    expect(ollamaUrl('http://localhost:11434', 'tags')).toBe('/api/ollama/tags');
    expect(ollamaUrl('http://127.0.0.1:11434', 'chat')).toBe('/api/ollama/chat');
  });

  it('leaves other addresses alone', () => {
    openedAt('192.168.1.20');
    expect(ollamaUrl('http://192.168.1.50:11434', 'chat')).toBe('http://192.168.1.50:11434/api/chat');
    expect(ollamaUrl('not an address', 'chat')).toBe('not an address/api/chat');
  });
});
