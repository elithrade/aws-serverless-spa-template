import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { afterEach, describe, expect, it, vi } from 'vitest';
import timeCheck from './timeCheck';

const withRoles = (roles?: string) =>
  ({
    requestContext: {
      authorizer:
        roles === undefined ? undefined : { jwt: { claims: { roles } } },
    },
  }) as unknown as APIGatewayProxyEventV2;

describe('timeCheck', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('returns the time when auth is disabled', async () => {
    vi.stubEnv('AUTH_ENABLED', 'false');
    const res = await timeCheck(withRoles());
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body!).time).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('requires the Member role when auth is enabled', async () => {
    vi.stubEnv('AUTH_ENABLED', 'true');
    expect((await timeCheck(withRoles())).statusCode).toBe(403);
    expect((await timeCheck(withRoles('[Admin]'))).statusCode).toBe(403);
    expect((await timeCheck(withRoles('[Admin Member]'))).statusCode).toBe(200);
  });
});
