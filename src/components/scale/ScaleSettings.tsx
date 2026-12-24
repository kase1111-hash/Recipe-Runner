import { useState } from 'react';
import { useProbes, useScale } from '../../contexts';
import { switchPretendScale } from '../../services/scaleFeed';
import { Button } from '../common';

export function ScaleSettings() {
  const { feed } = useScale();
  const { feed: server } = useProbes();
  const [failed, setFailed] = useState(false);
  const noServer = server.status === 'no-server' || server.status === 'connecting';

  return (
    <div style={{ marginTop: '1.75rem' }}>
      <h3 style={{ fontSize: '1rem', fontWeight: 600, color: 'var(--text-primary)' }}>Kitchen scale</h3>
      <p style={{ fontSize: '0.875rem', color: 'var(--text-tertiary)', margin: '0.25rem 0 0.75rem' }}>
        Real scales can't be connected yet. The pretend one shows what it would be like: start a baking recipe and
        pour with the buttons on the scale bar. It turns on for all your devices, until you turn it off or restart Recipe Runner.
      </p>
      <Button
        variant={feed ? 'secondary' : 'primary'}
        disabled={noServer}
        onClick={() => void switchPretendScale(!feed).then((worked) => setFailed(!worked))}
      >
        {feed ? 'Turn off the pretend scale' : 'Try a pretend scale'}
      </Button>
      {(failed || noServer) && (
        <p role="status" style={{ fontSize: '0.875rem', color: 'var(--warning-text)', marginTop: '0.5rem' }}>
          Recipe Runner isn't running on your computer, or this device can't reach it.
        </p>
      )}
    </div>
  );
}
