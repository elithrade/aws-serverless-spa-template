import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyStructuredResultV2,
} from 'aws-lambda';
import { getRoles, Roles } from './roles';

/**
 * Returns the server time. When the API has a JWT authorizer (AUTH_ENABLED),
 * the caller's token must also carry the Member role.
 */
export const timeCheck = async (
  event: APIGatewayProxyEventV2,
): Promise<APIGatewayProxyStructuredResultV2> => {
  if (
    process.env.AUTH_ENABLED === 'true' &&
    !getRoles(event).includes(Roles.Member)
  ) {
    return {
      statusCode: 403,
      body: JSON.stringify({
        message: `Requires role ${Roles.Member}`,
      }),
    };
  }
  return {
    statusCode: 200,
    body: JSON.stringify({ time: new Date().toISOString() }),
  };
};

export default timeCheck;
