import type { App } from 'aws-cdk-lib';
import type { AppConfig } from './config';
import { CertificateStack } from './CertificateStack';
import { ServiceStack } from './ServiceStack';
import { SpaStack } from './SpaStack';

export interface CreateStacksOptions {
  spaAssetPath: string;
}

export function createStacks(
  app: App,
  config: AppConfig,
  { spaAssetPath }: CreateStacksOptions,
) {
  const prefix = `${config.appName}-${config.environment}`;
  const env = { account: config.account, region: config.region };

  const certificate = new CertificateStack(app, `${prefix}-certificate`, {
    env: { account: config.account, region: 'us-east-1' },
    config,
  });

  const service = new ServiceStack(app, `${prefix}-service`, { env, config });

  const spa = new SpaStack(app, `${prefix}-spa`, {
    env,
    config,
    certificate: certificate.certificate,
    spaAssetPath,
  });
  // CloudFront points at the API by domain name, so deploy the API first.
  spa.addStackDependency(service);

  return { certificate, service, spa };
}
