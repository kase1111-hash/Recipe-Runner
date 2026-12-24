import { useEffect, useState } from 'react';
import { onLibraryChange } from '../db';

const SETTLE_MS = 50;

/** A number that goes up after the library changed, here or on another device */
export function useLibraryVersion(): number {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = onLibraryChange(() => {
      clearTimeout(timer);
      timer = setTimeout(() => setVersion((current) => current + 1), SETTLE_MS);
    });
    return () => {
      clearTimeout(timer);
      stop();
    };
  }, []);
  return version;
}
