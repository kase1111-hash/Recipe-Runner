import { act, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useKeepAwake } from './useKeepAwake';

const noSleep = vi.hoisted(() => ({ enable: vi.fn(() => Promise.resolve()), disable: vi.fn() }));
vi.mock('nosleep.js', () => ({ default: vi.fn(() => noSleep) }));

function Screen() {
  useKeepAwake();
  return null;
}

const settle = () => act(() => vi.dynamicImportSettled());

describe('useKeepAwake', () => {
  afterEach(() => {
    delete (navigator as { wakeLock?: unknown }).wakeLock;
    vi.unstubAllGlobals();
  });

  it('holds the wake lock, takes it again after the page was hidden, and lets go', async () => {
    const release = vi.fn();
    const request = vi.fn(async () => ({ release }));
    Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true });

    const { unmount } = render(<Screen />);
    await settle();
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    await settle();
    expect(request).toHaveBeenCalledTimes(2);
    unmount();
    expect(release).toHaveBeenCalled();
  });

  it('falls back to a silent video on phones, from the first tap', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const { unmount } = render(<Screen />);
    await settle();
    expect(noSleep.enable).not.toHaveBeenCalled();
    fireEvent.click(document.body);
    expect(noSleep.enable).toHaveBeenCalledTimes(1);
    unmount();
    expect(noSleep.disable).toHaveBeenCalled();
  });

  it('does nothing on a PC without wake lock', async () => {
    render(<Screen />);
    await settle();
    fireEvent.click(document.body);
    expect(noSleep.enable).not.toHaveBeenCalled();
  });
});
