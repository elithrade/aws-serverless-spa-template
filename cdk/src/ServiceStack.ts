import path from 'node:path';
import {
  CfnOutput,
  Duration,
  RemovalPolicy,
  Stack,
  type StackProps,
} from 'aws-cdk-lib';
import {
  CorsHttpMethod,
  DomainName,
  HttpApi,
  HttpMethod,
} from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpJwtAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import {
  Certificate,
  CertificateValidation,
} from 'aws-cdk-lib/aws-certificatemanager';
import { Architecture, LoggingFormat, Runtime } from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction, OutputFormat } from 'aws-cdk-lib/aws-lambda-nodejs';
import { LogGroup, type RetentionDays } from 'aws-cdk-lib/aws-logs';
import {
  ARecord,
  HealthCheck,
  HealthCheckType,
  RecordTarget,
} from 'aws-cdk-lib/aws-route53';
import { ApiGatewayv2DomainProperties } from 'aws-cdk-lib/aws-route53-targets';
import type { Construct } from 'constructs';
import type { AppConfig } from './config';
import { hostedZone } from './hostedZone';

const HANDLER_ENTRY = path.join(
  import.meta.dirname,
  '..',
  '..',
  'lambda',
  'service',
  'src',
  'index.ts',
);

export interface ServiceStackProps extends StackProps {
  config: AppConfig;
}

/**
 * HTTP API Gateway on a custom domain, backed by one Lambda function that
 * routes requests by route key. CloudFront forwards `/api/*` here.
 */
export class ServiceStack extends Stack {
  constructor(scope: Construct, id: string, props: ServiceStackProps) {
    super(scope, id, props);
    const { config } = props;
    const { domainName, auth, latencyRouting } = config.service;
    const removalPolicy =
      config.removalPolicy === 'destroy'
        ? RemovalPolicy.DESTROY
        : RemovalPolicy.RETAIN;

    const zone = hostedZone(this, config);

    const domain = new DomainName(this, 'DomainName', {
      domainName,
      certificate: new Certificate(this, 'Certificate', {
        domainName,
        validation: CertificateValidation.fromDns(zone),
      }),
    });

    const handler = new NodejsFunction(this, 'Handler', {
      entry: HANDLER_ENTRY,
      runtime: Runtime.NODEJS_24_X,
      architecture: Architecture.ARM_64,
      memorySize: 256,
      timeout: Duration.seconds(10),
      loggingFormat: LoggingFormat.JSON,
      logGroup: new LogGroup(this, 'HandlerLogs', {
        retention: config.service.logRetentionDays as RetentionDays,
        removalPolicy,
      }),
      environment: {
        AUTH_ENABLED: String(auth !== undefined),
        NODE_OPTIONS: '--enable-source-maps',
      },
      bundling: {
        format: OutputFormat.ESM,
        target: 'node24',
        minify: true,
        sourceMap: true,
      },
    });

    const api = new HttpApi(this, 'Api', {
      defaultDomainMapping: { domainName: domain },
      // The SPA calls the API through CloudFront on its own origin, so CORS
      // only matters for clients that call the API domain directly.
      corsPreflight: {
        allowHeaders: ['Authorization', 'Content-Type', 'Accept'],
        allowMethods: [CorsHttpMethod.ANY],
        allowOrigins: [`https://${config.spa.domainName}`],
        maxAge: Duration.days(10),
      },
    });

    const integration = new HttpLambdaIntegration('Integration', handler);
    const authorizer = auth
      ? new HttpJwtAuthorizer('JwtAuthorizer', auth.issuer, {
          jwtAudience: auth.audience,
        })
      : undefined;

    api.addRoutes({ path: '/', methods: [HttpMethod.GET], integration });
    api.addRoutes({
      path: '/api/time',
      methods: [HttpMethod.GET],
      integration,
      authorizer,
    });

    const target = RecordTarget.fromAlias(
      new ApiGatewayv2DomainProperties(
        domain.regionalDomainName,
        domain.regionalHostedZoneId,
      ),
    );

    if (latencyRouting) {
      // Health check against the region's own execute-api endpoint, so a
      // failing region drops out of DNS without affecting the others.
      const healthCheck = latencyRouting.healthCheck
        ? new HealthCheck(this, 'HealthCheck', {
            type: HealthCheckType.HTTPS,
            fqdn: `${api.apiId}.execute-api.${this.region}.${this.urlSuffix}`,
            resourcePath: '/',
            measureLatency: true,
            requestInterval: Duration.seconds(30),
          })
        : undefined;

      new ARecord(this, 'AliasRecord', {
        zone,
        recordName: domainName,
        target,
        region: this.region,
        setIdentifier: `${config.appName}-${config.environment}-${this.region}`,
        healthCheck,
      });
    } else {
      new ARecord(this, 'AliasRecord', {
        zone,
        recordName: domainName,
        target,
      });
    }

    new CfnOutput(this, 'ApiUrl', { value: `https://${domainName}` });
  }
}
