import { Stack, type StackProps } from 'aws-cdk-lib';
import {
  Certificate,
  CertificateValidation,
  type ICertificate,
} from 'aws-cdk-lib/aws-certificatemanager';
import type { Construct } from 'constructs';
import type { AppConfig } from './config';
import { hostedZone } from './hostedZone';

export interface CertificateStackProps extends StackProps {
  config: AppConfig;
}

/**
 * CloudFront only accepts certificates from us-east-1. This stack lives there
 * and hands the certificate to SpaStack through a cross-region reference.
 */
export class CertificateStack extends Stack {
  readonly certificate: ICertificate;

  constructor(scope: Construct, id: string, props: CertificateStackProps) {
    super(scope, id, { ...props, crossRegionReferences: true });

    this.certificate = new Certificate(this, 'SpaCertificate', {
      domainName: props.config.spa.domainName,
      validation: CertificateValidation.fromDns(hostedZone(this, props.config)),
    });
  }
}
