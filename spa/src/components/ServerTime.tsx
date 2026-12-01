import { Alert, Button, CircularProgress, Stack } from '@mui/material';
import { useCallback, useEffect, useState } from 'react';

type State =
  | { status: 'loading' }
  | { status: 'ok'; time: string }
  | { status: 'error'; message: string };

/**
 * Calls GET /api/time. In production CloudFront forwards /api/* to API
 * Gateway; in development the Vite proxy does (see vite.config.ts).
 */
export default function ServerTime() {
  const [state, setState] = useState<State>({ status: 'loading' });

  const load = useCallback(async (signal?: AbortSignal) => {
    setState({ status: 'loading' });
    try {
      const res = await fetch('/api/time', { signal });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(body.message ?? `HTTP ${res.status}`);
      }
      setState({ status: 'ok', time: new Date(body.time).toLocaleString() });
    } catch (error) {
      if (signal?.aborted) return;
      setState({
        status: 'error',
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  return (
    <Stack direction='row' spacing={2} sx={{ alignItems: 'center' }}>
      {state.status === 'loading' && <CircularProgress size={24} />}
      {state.status === 'ok' && (
        <Alert severity='success' sx={{ flex: 1 }}>
          API server time: {state.time}
        </Alert>
      )}
      {state.status === 'error' && (
        <Alert severity='warning' sx={{ flex: 1 }}>
          Could not reach /api/time: {state.message}
        </Alert>
      )}
      <Button
        variant='outlined'
        onClick={() => void load()}
        disabled={state.status === 'loading'}
      >
        Refresh
      </Button>
    </Stack>
  );
}
