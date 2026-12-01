import {
  CfnOutput,
  Duration,
  RemovalPolicy,
  Stack,
  type StackProps,
} from 'aws-cdk-lib';
import {
  Certificate,
  type ICertificate,
} from 'aws-cdk-lib/aws-certificatemanager';
import {
  AllowedMethods,
  CachePolicy,
  Distribution,
  Function as CloudFrontFunction,
  FunctionCode,
  FunctionEventType,
  FunctionRuntime,
  HeadersFrameOption,
  HeadersReferrerPolicy,
  HttpVersion,
  OriginProtocolPolicy,
  OriginRequestPolicy,
  PriceClass,
  ResponseHeadersPolicy,
  SecurityPolicyProtocol,
  ViewerProtocolPolicy,
  CacheHeaderBehavior,
  CacheQueryStringBehavior,
  CacheCookieBehavior,
} from 'aws-cdk-lib/aws-cloudfront';
import { HttpOrigin, S3BucketOrigin } from 'aws-cdk-lib/aws-cloudfront-origins';
import { AaaaRecord, ARecord, RecordTarget } from 'aws-cdk-lib/aws-route53';
import { CloudFrontTarget } from 'aws-cdk-lib/aws-route53-targets';
import {
  BlockPublicAccess,
  Bucket,
  BucketEncryption,
} from 'aws-cdk-lib/aws-s3';
import { BucketDeployment, Source } from 'aws-cdk-lib/aws-s3-deployment';
import type { Construct } from 'constructs';
import type { AppConfig } from './config';
import { hostedZone } from './hostedZone';

/**
 * Rewrites any request whose last path segment has no `.` to `/index.html`,
 * so browser-routed paths like `/projects/42` load the app. Requests for
 * files (`/assets/index-abc.js`) pass through unchanged.
 */
export const SPA_ROUTING_FUNCTION = `
function handler(event) {
  var request = event.request;
  var lastSegment = request.uri.substring(request.uri.lastIndexOf('/') + 1);
  if (lastSegment.indexOf('.') === -1) {
    request.uri = '/index.html';
  }
  return request;
}
`;

export interface SpaStackProps extends StackProps {
  config: AppConfig;
  /**
   * Certificate for `spa.domainName`, in us-east-1. Omit it to import
   * `spa.certificateArn` from the config instead.
   */
  certificate?: ICertificate;
  /** Directory holding the built SPA (`spa/dist`). */
  spaAssetPath: string;
}

/**
 * Private S3 bucket behind CloudFront, with `/api/*` forwarded to the API
 * domain from ServiceStack.
 */
export class SpaStack extends Stack {
  constructor(scope: Construct, id: string, props: SpaStackProps) {
    super(scope, id, { ...props, crossRegionReferences: true });
    const { config } = props;
    const { domainName, certificateArn } = config.spa;
    const certificate =
      props.certificate ??
      (certificateArn
        ? Certificate.fromCertificateArn(this, 'Certificate', certificateArn)
        : undefined);
    if (!certificate) {
      throw new Error('SpaStack needs a certificate or spa.certificateArn');
    }
    const destroy = config.removalPolicy === 'destroy';

    const bucket = new Bucket(this, 'Bucket', {
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      encryption: BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: destroy ? RemovalPolicy.DESTROY : RemovalPolicy.RETAIN,
      autoDeleteObjects: destroy,
    });

    const spaRouting = new CloudFrontFunction(this, 'SpaRouting', {
      runtime: FunctionRuntime.JS_2_0,
      code: FunctionCode.fromInline(SPA_ROUTING_FUNCTION),
      comment: 'Serve index.html for browser-routed paths',
    });

    const securityHeaders = new ResponseHeadersPolicy(this, 'SecurityHeaders', {
      securityHeadersBehavior: {
        strictTransportSecurity: {
          accessControlMaxAge: Duration.days(730),
          includeSubdomains: true,
          preload: true,
          override: true,
        },
        contentTypeOptions: { override: true },
        frameOptions: { frameOption: HeadersFrameOption.DENY, override: true },
        referrerPolicy: {
          referrerPolicy: HeadersReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN,
          override: true,
        },
      },
    });

    // API responses are not cached (default TTL 0). Authorization has to be
    // part of a cache policy for CloudFront to forward it, and CloudFront only
    // allows headers in a cache policy when caching is possible, hence the
    // 1-second max TTL. It also keeps one user's response from serving another.
    const apiCachePolicy = new CachePolicy(this, 'ApiCachePolicy', {
      defaultTtl: Duration.seconds(0),
      minTtl: Duration.seconds(0),
      maxTtl: Duration.seconds(1),
      headerBehavior: CacheHeaderBehavior.allowList('Authorization'),
      queryStringBehavior: CacheQueryStringBehavior.all(),
      cookieBehavior: CacheCookieBehavior.none(),
    });

    const distribution = new Distribution(this, 'Distribution', {
      domainNames: [domainName],
      certificate,
      defaultRootObject: 'index.html',
      minimumProtocolVersion: SecurityPolicyProtocol.TLS_V1_2_2025,
      httpVersion: HttpVersion.HTTP2_AND_3,
      enableIpv6: true,
      // Config values match the PriceClass enum values (PriceClass_100, ...).
      priceClass: config.spa.priceClass as PriceClass,
      defaultBehavior: {
        origin: S3BucketOrigin.withOriginAccessControl(bucket),
        viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        cachePolicy: CachePolicy.CACHING_OPTIMIZED,
        responseHeadersPolicy: securityHeaders,
        functionAssociations: [
          {
            function: spaRouting,
            eventType: FunctionEventType.VIEWER_REQUEST,
          },
        ],
      },
      additionalBehaviors: {
        '/api/*': {
          origin: new HttpOrigin(config.service.domainName, {
            protocolPolicy: OriginProtocolPolicy.HTTPS_ONLY,
          }),
          viewerProtocolPolicy: ViewerProtocolPolicy.HTTPS_ONLY,
          allowedMethods: AllowedMethods.ALLOW_ALL,
          cachePolicy: apiCachePolicy,
          // API Gateway routes on Host, so it must see its own domain name.
          originRequestPolicy:
            OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
          responseHeadersPolicy: securityHeaders,
        },
      },
    });

    const zone = hostedZone(this, config);
    const target = RecordTarget.fromAlias(new CloudFrontTarget(distribution));
    new ARecord(this, 'AliasRecord', { zone, recordName: domainName, target });
    new AaaaRecord(this, 'AliasRecordIpv6', {
      zone,
      recordName: domainName,
      target,
    });

    new BucketDeployment(this, 'Deploy', {
      sources: [Source.asset(props.spaAssetPath)],
      destinationBucket: bucket,
      distribution,
      memoryLimit: 512,
    });

    new CfnOutput(this, 'SpaUrl', { value: `https://${domainName}` });
  }
}
