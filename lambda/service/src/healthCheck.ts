import type { APIGatewayProxyStructuredResultV2 } from 'aws-lambda';

export const healthCheck =
  async (): Promise<APIGatewayProxyStructuredResultV2> => ({
    statusCode: 200,
    body: JSON.stringify({ message: 'success' }),
  });

export default healthCheck;
