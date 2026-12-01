import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';

export const Roles = {
  Member: 'Member',
} as const;

/**
 * Reads the `roles` claim from the JWT authorizer context. API Gateway passes
 * array claims as a string like "[Admin Member]", so both forms are handled.
 */
export function getRoles(event: unknown): string[] {
  const claims = (event as Partial<APIGatewayProxyEventV2WithJWTAuthorizer>)
    .requestContext?.authorizer?.jwt?.claims;
  const roles: unknown = claims?.roles;

  if (Array.isArray(roles)) {
    return roles.filter((r): r is string => typeof r === 'string');
  }
  if (
    typeof roles === 'string' &&
    roles.startsWith('[') &&
    roles.endsWith(']')
  ) {
    return roles.slice(1, -1).split(' ').filter(Boolean);
  }
  return [];
}
