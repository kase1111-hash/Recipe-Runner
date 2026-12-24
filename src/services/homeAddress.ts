import { isOnServerComputer } from './ollama';

/**
 * The address of this app that phones and tablets at home can open. On the
 * computer itself the page is at "localhost", which means nothing to them.
 */
export async function homeAddress(): Promise<string> {
  const here = window.location.origin;
  if (!isOnServerComputer()) return here;
  try {
    const response = await fetch('/api/health');
    const { homeUrls } = await response.json();
    return typeof homeUrls?.[0] === 'string' ? homeUrls[0] : here;
  } catch {
    return here; // No kitchen server, so no other address to offer
  }
}
