import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { CONFIG_DIR, parseConfig, type AppConfig } from '../src/config';
import { createStacks } from '../src/stacks';

const example = JSON.parse(
  readFileSync(path.join(CONFIG_DIR, 'example.json'), 'utf8'),
);

// Created at load time: describe() bodies below synthesize before hooks run.
const spaAssetPath = mkdtempSync(path.join(tmpdir(), 'spa-dist-'));
writeFileSync(path.join(spaAssetPath, 'index.html'), '<!doctype html>');

function synth(overrides: (config: AppConfig) => void = () => undefined) {
  const config = parseConfig(structuredClone(example));
  overrides(config);
  const stacks = createStacks(new App(), config, { spaAssetPath });
  return {
    certificate: stacks.certificate && Template.fromStack(stacks.certificate),
    service: Template.fromStack(stacks.service),
    spa: Template.fromStack(stacks.spa),
    stacks,
  };
}

describe('CertificateStack', () => {
  it('creates a DNS-validated certificate for the SPA domain in us-east-1', () => {
    const { certificate, stacks } = synth();
    expect(stacks.certificate?.region).toBe('us-east-1');
    certificate!.hasResourceProperties('AWS::CertificateManager::Certificate', {
      DomainName: 'app.example.com',
      ValidationMethod: 'DNS',
    });
  });

  it('is skipped when spa.certificateArn is set', () => {
    const arn =
      'arn:aws:acm:us-east-1:123456789012:certificate/11111111-2222-3333-4444-555555555555';
    const { stacks, spa } = synth((c) => {
      c.spa.certificateArn = arn;
    });
    expect(stacks.certificate).toBeUndefined();
    spa.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: Match.objectLike({
        ViewerCertificate: Match.objectLike({ AcmCertificateArn: arn }),
      }),
    });
  });
});

describe('SpaStack', () => {
  const { spa } = synth();

  it('keeps the bucket private and TLS-only', () => {
    spa.hasResourceProperties('AWS::S3::Bucket', {
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      },
    });
    spa.hasResourceProperties('AWS::S3::BucketPolicy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Effect: 'Deny',
            Condition: { Bool: { 'aws:SecureTransport': 'false' } },
          }),
        ]),
      },
    });
  });

  it('uses origin access control and no Lambda@Edge or OAI', () => {
    spa.resourceCountIs('AWS::CloudFront::OriginAccessControl', 1);
    spa.resourceCountIs('AWS::CloudFront::CloudFrontOriginAccessIdentity', 0);
    const [dist] = Object.values(
      spa.findResources('AWS::CloudFront::Distribution'),
    );
    expect(JSON.stringify(dist)).not.toContain('LambdaFunctionAssociations');
  });

  it('runs the SPA routing function on the default behavior only', () => {
    spa.hasResourceProperties('AWS::CloudFront::Function', {
      FunctionConfig: Match.objectLike({ Runtime: 'cloudfront-js-2.0' }),
    });
    spa.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: Match.objectLike({
        DefaultCacheBehavior: Match.objectLike({
          FunctionAssociations: [
            Match.objectLike({ EventType: 'viewer-request' }),
          ],
        }),
        CacheBehaviors: [
          Match.objectLike({
            PathPattern: '/api/*',
            FunctionAssociations: Match.absent(),
            AllowedMethods: Match.arrayWith(['POST', 'DELETE']),
          }),
        ],
        Aliases: ['app.example.com'],
        HttpVersion: 'http2and3',
        ViewerCertificate: Match.objectLike({
          MinimumProtocolVersion: 'TLSv1.2_2025',
        }),
      }),
    });
  });

  it('sends HSTS through a response headers policy', () => {
    spa.hasResourceProperties('AWS::CloudFront::ResponseHeadersPolicy', {
      ResponseHeadersPolicyConfig: Match.objectLike({
        SecurityHeadersConfig: Match.objectLike({
          StrictTransportSecurity: {
            AccessControlMaxAgeSec: 63072000,
            IncludeSubdomains: true,
            Preload: true,
            Override: true,
          },
        }),
      }),
    });
  });

  it('forwards Authorization to the API and does not cache by default', () => {
    spa.hasResourceProperties('AWS::CloudFront::CachePolicy', {
      CachePolicyConfig: Match.objectLike({
        DefaultTTL: 0,
        ParametersInCacheKeyAndForwardedToOrigin: Match.objectLike({
          HeadersConfig: {
            HeaderBehavior: 'whitelist',
            Headers: ['Authorization'],
          },
        }),
      }),
    });
  });

  it('points A and AAAA records at the distribution', () => {
    spa.resourcePropertiesCountIs(
      'AWS::Route53::RecordSet',
      { Name: 'app.example.com.', Type: 'A' },
      1,
    );
    spa.resourcePropertiesCountIs(
      'AWS::Route53::RecordSet',
      { Name: 'app.example.com.', Type: 'AAAA' },
      1,
    );
  });
});

describe('SPA routing function', async () => {
  const { SPA_ROUTING_FUNCTION } = await import('../src/SpaStack');
  const handler = new Function(
    `${SPA_ROUTING_FUNCTION}; return handler;`,
  )() as (e: { request: { uri: string } }) => { uri: string };
  const route = (uri: string) => handler({ request: { uri } }).uri;

  it.each([
    ['/', '/index.html'],
    ['/projects/42', '/index.html'],
    ['/projects/customer.last/', '/index.html'],
    ['/assets/index-abc.js', '/assets/index-abc.js'],
    ['/favicon.svg', '/favicon.svg'],
  ])('%s -> %s', (uri, expected) => {
    expect(route(uri)).toBe(expected);
  });
});

describe('ServiceStack', () => {
  it('runs the handler on Node.js 24 arm64 with JSON logs', () => {
    const { service } = synth();
    service.hasResourceProperties('AWS::Lambda::Function', {
      Runtime: 'nodejs24.x',
      Architectures: ['arm64'],
      LoggingConfig: Match.objectLike({ LogFormat: 'JSON' }),
      Environment: { Variables: Match.objectLike({ AUTH_ENABLED: 'false' }) },
    });
    service.hasResourceProperties('AWS::Logs::LogGroup', {
      RetentionInDays: 30,
    });
  });

  it('has no authorizer unless auth is configured', () => {
    synth().service.resourceCountIs('AWS::ApiGatewayV2::Authorizer', 0);
  });

  it('protects /api/time with a JWT authorizer when auth is configured', () => {
    const { service } = synth((c) => {
      c.service.auth = {
        issuer: 'https://issuer.example.com/',
        audience: ['my-api'],
      };
    });
    service.hasResourceProperties('AWS::ApiGatewayV2::Authorizer', {
      AuthorizerType: 'JWT',
      JwtConfiguration: {
        Issuer: 'https://issuer.example.com/',
        Audience: ['my-api'],
      },
    });
    service.hasResourceProperties('AWS::ApiGatewayV2::Route', {
      RouteKey: 'GET /api/time',
      AuthorizationType: 'JWT',
    });
    service.hasResourceProperties('AWS::ApiGatewayV2::Route', {
      RouteKey: 'GET /',
      AuthorizationType: 'NONE',
    });
    service.hasResourceProperties('AWS::Lambda::Function', {
      Environment: { Variables: Match.objectLike({ AUTH_ENABLED: 'true' }) },
    });
  });

  it('uses a simple alias record by default', () => {
    const { service } = synth();
    service.resourceCountIs('AWS::Route53::HealthCheck', 0);
    service.hasResourceProperties('AWS::Route53::RecordSet', {
      Name: 'api.example.com.',
      Type: 'A',
      Region: Match.absent(),
    });
  });

  it('adds latency routing and an optional health check', () => {
    const { service } = synth((c) => {
      c.service.latencyRouting = { healthCheck: true };
    });
    service.hasResourceProperties('AWS::Route53::HealthCheck', {
      HealthCheckConfig: Match.objectLike({
        Type: 'HTTPS',
        ResourcePath: '/',
        MeasureLatency: true,
      }),
    });
    service.hasResourceProperties('AWS::Route53::RecordSet', {
      Name: 'api.example.com.',
      Region: 'ap-southeast-2',
      SetIdentifier: 'aws-serverless-spa-template-example-ap-southeast-2',
      HealthCheckId: Match.anyValue(),
    });
  });
});

describe('parseConfig', () => {
  it('only accepts us-east-1 certificate ARNs', () => {
    const withArn = (certificateArn: string) => ({
      ...example,
      spa: { ...example.spa, certificateArn },
    });
    expect(() =>
      parseConfig(
        withArn('arn:aws:acm:ap-southeast-2:123456789012:certificate/abc-123'),
      ),
    ).toThrow(/spa\.certificateArn/);
    expect(() =>
      parseConfig(
        withArn('arn:aws:acm:us-east-1:123456789012:certificate/abc-123'),
      ),
    ).not.toThrow();
  });

  it('accepts the example config', () => {
    expect(() => parseConfig(example)).not.toThrow();
  });

  it('reports every problem at once', () => {
    const bad = {
      ...example,
      account: '123',
      spa: { domainName: 'app.other.com' },
      service: { domainName: 'api.example.com', auth: { issuer: 'x' } },
    };
    expect(() => parseConfig(bad)).toThrow(/12-digit/);
    expect(() => parseConfig(bad)).toThrow(
      /spa\.domainName \(app\.other\.com\)/,
    );
    expect(() => parseConfig(bad)).toThrow(/service\.auth\.audience/);
  });
});
