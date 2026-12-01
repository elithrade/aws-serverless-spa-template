import { randomUUID } from 'node:crypto';
import type {
  APIGatewayProxyHandlerV2,
  APIGatewayProxyStructuredResultV2,
} from 'aws-lambda';
import healthCheck from './healthCheck';
import timeCheck from './timeCheck';
import type { AsyncRouteHandler } from './types';

// API Gateway adds CORS headers itself (see corsPreflight in ServiceStack).
const BASE_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
};

const routes: Record<string, AsyncRouteHandler> = {
  'GET /': healthCheck,
  'GET /api/time': timeCheck,
};

export const handler: APIGatewayProxyHandlerV2 = async (
  event,
  context,
): Promise<APIGatewayProxyStructuredResultV2> => {
  const route = routes[event.routeKey];
  if (!route) {
    return respond(404, { message: 'Not found' });
  }

  try {
    const response = await route(event, context);
    return {
      ...response,
      headers: { ...BASE_HEADERS, ...response.headers },
    };
  } catch (error) {
    const logId = randomUUID();
    console.error(
      JSON.stringify({
        message: 'Unhandled error',
        logId,
        routeKey: event.routeKey,
        error: error instanceof Error ? error.stack : String(error),
      }),
    );
    return respond(500, { message: 'Server Error', logId });
  }
};

function respond(
  statusCode: number,
  body: unknown,
): APIGatewayProxyStructuredResultV2 {
  return { statusCode, headers: BASE_HEADERS, body: JSON.stringify(body) };
}
