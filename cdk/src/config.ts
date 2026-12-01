import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import type { App } from 'aws-cdk-lib';

export const CONFIG_DIR = path.join(import.meta.dirname, '..', 'config');

export type PriceClassName =
  'PriceClass_100' | 'PriceClass_200' | 'PriceClass_All';

export interface AppConfig {
  /** AWS account to deploy to. */
  account: string;
  /** Region for the S3 bucket, API and Lambda. CloudFront's certificate always goes in us-east-1. */
  region: string;
  /** Prefix for stack names. */
  appName: string;
  /** Deployment environment name, e.g. dev or prod. Part of the stack names. */
  environment: string;
  /** `destroy` deletes buckets and logs on `cdk destroy`; `retain` keeps them. */
  removalPolicy: 'destroy' | 'retain';
  /** Route 53 public hosted zone that both domain names live in. */
  hostedZone: {
    name: string;
    /** Set this to skip the zone lookup, so `cdk synth` runs without AWS credentials. */
    id?: string;
  };
  spa: {
    domainName: string;
    priceClass: PriceClassName;
    /**
     * ARN of an existing us-east-1 ACM certificate for `domainName`. When set,
     * no us-east-1 stack is deployed, for accounts that can't run
     * CloudFormation in us-east-1.
     */
    certificateArn?: string;
  };
  service: {
    domainName: string;
    logRetentionDays: number;
    /** When set, `/api/time` requires a JWT from this issuer and audience. */
    auth?: {
      issuer: string;
      audience: string[];
    };
    /**
     * When set, the API's DNS record uses latency-based routing, so the
     * service can be deployed to more than one region behind one name.
     */
    latencyRouting?: {
      /** Add a Route 53 health check so unhealthy regions drop out of DNS. */
      healthCheck: boolean;
    };
  };
}

const PRICE_CLASSES: PriceClassName[] = [
  'PriceClass_100',
  'PriceClass_200',
  'PriceClass_All',
];

/**
 * Loads `cdk/config/<env>.json`, where `<env>` comes from `-c env=<name>`.
 */
export function loadConfig(app: App): AppConfig {
  const env: unknown = app.node.tryGetContext('env');
  if (typeof env !== 'string' || env === '') {
    throw new Error(
      'Pass the environment to deploy with -c env=<name>, which reads cdk/config/<name>.json. ' +
        'Copy cdk/config/example.json to get started.',
    );
  }
  const file = path.join(CONFIG_DIR, `${env}.json`);
  if (!existsSync(file)) {
    throw new Error(
      `Config file ${file} does not exist. Copy cdk/config/example.json to cdk/config/${env}.json and fill it in.`,
    );
  }
  return parseConfig(JSON.parse(readFileSync(file, 'utf8')), file);
}

export function parseConfig(raw: unknown, source = 'config'): AppConfig {
  const errors: string[] = [];
  const root = asObject(raw, '', errors);

  const str = (obj: Record<string, unknown>, key: string, where: string) => {
    const value = obj[key];
    if (typeof value !== 'string' || value === '') {
      errors.push(`${where}${key} must be a non-empty string`);
      return '';
    }
    return value;
  };

  const account = str(root, 'account', '');
  if (account && !/^\d{12}$/.test(account)) {
    errors.push('account must be a 12-digit AWS account ID');
  }
  const region = str(root, 'region', '');
  const appName = str(root, 'appName', '');
  const environment = str(root, 'environment', '');

  const removalPolicy = root.removalPolicy;
  if (removalPolicy !== 'destroy' && removalPolicy !== 'retain') {
    errors.push('removalPolicy must be "destroy" or "retain"');
  }

  const zone = asObject(root.hostedZone, 'hostedZone', errors);
  const zoneName = str(zone, 'name', 'hostedZone.');
  const zoneId = zone.id;
  if (zoneId !== undefined && (typeof zoneId !== 'string' || zoneId === '')) {
    errors.push('hostedZone.id must be a non-empty string when set');
  }

  const spa = asObject(root.spa, 'spa', errors);
  const spaDomain = str(spa, 'domainName', 'spa.');
  const priceClass = spa.priceClass ?? 'PriceClass_100';
  if (!PRICE_CLASSES.includes(priceClass as PriceClassName)) {
    errors.push(`spa.priceClass must be one of ${PRICE_CLASSES.join(', ')}`);
  }
  const certificateArn = spa.certificateArn;
  if (
    certificateArn !== undefined &&
    (typeof certificateArn !== 'string' ||
      !/^arn:aws:acm:us-east-1:\d{12}:certificate\/[\w-]+$/.test(
        certificateArn,
      ))
  ) {
    errors.push(
      'spa.certificateArn must be an ACM certificate ARN in us-east-1 (CloudFront only accepts those)',
    );
  }

  const service = asObject(root.service, 'service', errors);
  const serviceDomain = str(service, 'domainName', 'service.');
  const logRetentionDays = service.logRetentionDays ?? 30;
  if (typeof logRetentionDays !== 'number' || logRetentionDays <= 0) {
    errors.push('service.logRetentionDays must be a positive number');
  }

  let auth: AppConfig['service']['auth'];
  if (service.auth !== undefined) {
    const a = asObject(service.auth, 'service.auth', errors);
    const issuer = str(a, 'issuer', 'service.auth.');
    const audience = a.audience;
    if (
      !Array.isArray(audience) ||
      audience.length === 0 ||
      !audience.every((x) => typeof x === 'string' && x !== '')
    ) {
      errors.push('service.auth.audience must be a non-empty array of strings');
    }
    auth = { issuer, audience: audience as string[] };
  }

  let latencyRouting: AppConfig['service']['latencyRouting'];
  if (service.latencyRouting !== undefined) {
    const l = asObject(
      service.latencyRouting,
      'service.latencyRouting',
      errors,
    );
    latencyRouting = { healthCheck: l.healthCheck === true };
  }

  for (const [label, domain] of [
    ['spa.domainName', spaDomain],
    ['service.domainName', serviceDomain],
  ] as const) {
    if (domain && zoneName && !isInZone(domain, zoneName)) {
      errors.push(
        `${label} (${domain}) must be inside hostedZone.name (${zoneName})`,
      );
    }
  }
  if (spaDomain && spaDomain === serviceDomain) {
    errors.push('spa.domainName and service.domainName must differ');
  }

  if (errors.length > 0) {
    throw new Error(`Invalid ${source}:\n  - ${errors.join('\n  - ')}`);
  }

  return {
    account,
    region,
    appName,
    environment,
    removalPolicy: removalPolicy as AppConfig['removalPolicy'],
    hostedZone: { name: zoneName, id: zoneId as string | undefined },
    spa: {
      domainName: spaDomain,
      priceClass: priceClass as PriceClassName,
      certificateArn: certificateArn as string | undefined,
    },
    service: {
      domainName: serviceDomain,
      logRetentionDays: logRetentionDays as number,
      auth,
      latencyRouting,
    },
  };
}

function asObject(
  value: unknown,
  where: string,
  errors: string[],
): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    errors.push(`${where || 'config'} must be an object`);
    return {};
  }
  return value as Record<string, unknown>;
}

function isInZone(domain: string, zone: string): boolean {
  const d = domain.toLowerCase().replace(/\.$/, '');
  const z = zone.toLowerCase().replace(/\.$/, '');
  return d === z || d.endsWith(`.${z}`);
}
