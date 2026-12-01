import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from './App';

const mockFetch = (status: number, body: unknown) =>
  vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(new Response(JSON.stringify(body), { status }));

describe('App', () => {
  afterEach(() => vi.restoreAllMocks());

  it('renders the heading', async () => {
    mockFetch(200, { time: '2026-12-01T00:00:00.000Z' });
    render(<App />);
    expect(
      screen.getByRole('heading', { name: 'Serverless SPA on AWS' }),
    ).toBeInTheDocument();
    expect(await screen.findByText(/API server time/)).toBeInTheDocument();
  });

  it('shows the API error message', async () => {
    mockFetch(403, { message: 'Requires role Member' });
    render(<App />);
    expect(
      await screen.findByText(
        /Could not reach \/api\/time: Requires role Member/,
      ),
    ).toBeInTheDocument();
  });
});
