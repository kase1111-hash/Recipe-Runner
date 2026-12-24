/** True when the app was opened on the computer it runs on */
export function isOnServerComputer(host = window.location.hostname): boolean {
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
}

/**
 * Where to reach Ollama. "localhost" in the settings means the computer running
 * Recipe Runner, but on a phone it would mean the phone. So other devices go
 * through the kitchen server, which passes the request on.
 */
export function ollamaUrl(endpoint: string, action: 'chat' | 'tags'): string {
  let host = '';
  try {
    host = new URL(endpoint).hostname;
  } catch {
    // Not an address: let the request fail with the usual message
  }
  return isOnServerComputer(host) && !isOnServerComputer() ? `/api/ollama/${action}` : `${endpoint}/api/${action}`;
}
