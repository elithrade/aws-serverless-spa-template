import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyStructuredResultV2,
  Context,
} from 'aws-lambda';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { handler } from './index';

const call = async (event: object) =>
  (await handler(
    event as APIGatewayProxyEventV2,
    {} as Context,
    () => undefined,
  )) as APIGatewayProxyStructuredResultV2 & {
    headers: Record<string, string>;
    body: string;
  };

describe('handler', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('answers the health check', async () => {
    const res = await call({ routeKey: 'GET /', requestContext: {} });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect(JSON.parse(res.body)).toEqual({ message: 'success' });
  });

  it('returns 404 for unknown routes', async () => {
    const res = await call({ routeKey: 'POST /nope', requestContext: {} });
    expect(res.statusCode).toBe(404);
  });

  it('returns 500 with a log id when a route throws', async () => {
    vi.stubEnv('AUTH_ENABLED', 'true');
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const res = await call({
      routeKey: 'GET /api/time',
      get requestContext() {
        throw new Error('boom');
      },
    });

    expect(res.statusCode).toBe(500);
    const body = JSON.parse(res.body);
    expect(body.message).toBe('Server Error');
    expect(body.logId).toMatch(/^[0-9a-f-]{36}$/);
    expect(log.mock.calls[0][0]).toContain(body.logId);
  });
});
