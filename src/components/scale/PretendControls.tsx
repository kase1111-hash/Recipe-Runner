// Your hands, for the pretend scale. A real scale doesn't need any of this.

import { useEffect, useRef } from 'react';
import { pretendScale } from '../../services/scaleFeed';
import { Button } from '../common';

const POUR_EVERY_MS = 150;
/** Gently at first, so that small amounts can be poured too */
const GENTLE_G = 3;
const GENTLE_TIMES = 4;
const FAST_G = 6;

export function PretendControls({ bowl }: { bowl: boolean }) {
  const pouring = useRef<number | undefined>(undefined);
  const stop = () => {
    window.clearInterval(pouring.current);
    pouring.current = undefined;
  };
  useEffect(() => stop, []);

  function start() {
    stop();
    let times = 0;
    const pour = () => pretendScale({ add: times++ < GENTLE_TIMES ? GENTLE_G : FAST_G });
    pour();
    pouring.current = window.setInterval(pour, POUR_EVERY_MS);
  }

  return (
    <div className="scale-pretend">
      <span>Pretend scale: play with it here</span>
      <div>
        <Button variant="secondary" size="sm" onClick={() => pretendScale({ bowl: !bowl })}>
          {bowl ? 'Bowl off' : 'Bowl on'}
        </Button>
        <Button
          size="sm"
          className="scale-pour"
          onPointerDown={(e) => {
            if (e.button > 0) return; // Right-click
            // Keeps pouring when the finger slides off the button a little
            e.currentTarget.setPointerCapture?.(e.pointerId);
            start();
          }}
          onPointerUp={stop}
          onPointerCancel={stop}
          onLostPointerCapture={stop}
          onContextMenu={(e) => e.preventDefault()}
          onKeyDown={(e) => {
            if (e.key !== ' ' && e.key !== 'Enter') return;
            e.preventDefault(); // Holding the key repeats it
            pretendScale({ add: GENTLE_G });
          }}
        >
          Hold to pour
        </Button>
        <Button variant="secondary" size="sm" onClick={() => pretendScale({ add: 5 })}>+5 g</Button>
        <Button variant="secondary" size="sm" onClick={() => pretendScale({ add: -5 })}>−5 g</Button>
      </div>
    </div>
  );
}
