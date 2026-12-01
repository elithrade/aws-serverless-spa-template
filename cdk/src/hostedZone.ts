import { HostedZone, type IHostedZone } from 'aws-cdk-lib/aws-route53';
import type { Construct } from 'constructs';
import type { AppConfig } from './config';

/**
 * Returns the configured hosted zone. With `hostedZone.id` set this needs no
 * AWS call; without it, CDK looks the zone up at synth time and caches the
 * result in `cdk.context.json`.
 */
export function hostedZone(scope: Construct, config: AppConfig): IHostedZone {
  const { name, id } = config.hostedZone;
  return id
    ? HostedZone.fromHostedZoneAttributes(scope, 'Zone', {
        hostedZoneId: id,
        zoneName: name,
      })
    : HostedZone.fromLookup(scope, 'Zone', { domainName: name });
}
