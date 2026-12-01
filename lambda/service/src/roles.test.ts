import { describe, expect, it } from 'vitest';
import { getRoles } from './roles';

const event = (roles: unknown) => ({
  requestContext: { authorizer: { jwt: { claims: { roles } } } },
});

describe('getRoles', () => {
  it('parses the bracketed string API Gateway sends for array claims', () => {
    expect(getRoles(event('[Admin Member]'))).toEqual(['Admin', 'Member']);
    expect(getRoles(event('[]'))).toEqual([]);
  });

  it('accepts a real array', () => {
    expect(getRoles(event(['Member', 3]))).toEqual(['Member']);
  });

  it('returns no roles when there is no authorizer or claim', () => {
    expect(getRoles({ requestContext: {} })).toEqual([]);
    expect(getRoles(event('Member'))).toEqual([]);
    expect(getRoles({})).toEqual([]);
  });
});
