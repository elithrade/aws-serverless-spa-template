// Keeps account IDs and domain names from the deployment config out of
// public CI output (logs and PR comments are visible on a public repo).
//
//   node config-identifiers.mjs mask      print ::add-mask:: for each value
//   node config-identifiers.mjs redact    copy stdin to stdout with values replaced
import { readFileSync } from 'node:fs';

const config = JSON.parse(readFileSync('cdk/config/dev.json', 'utf8'));
const pairs = [
  [config.spa?.certificateArn, '<spa-certificate-arn>'],
  [config.spa?.domainName, '<spa-domain>'],
  [config.service?.domainName, '<api-domain>'],
  [config.hostedZone?.id, '<hosted-zone-id>'],
  [config.hostedZone?.name, '<hosted-zone>'],
  [config.account, '<account>'],
].filter(([value]) => typeof value === 'string' && value !== '');

const mode = process.argv[2];
if (mode === 'mask') {
  for (const [value] of pairs) console.log(`::add-mask::${value}`);
} else if (mode === 'redact') {
  let text = readFileSync(0, 'utf8');
  // Longest values first, so a domain is replaced before the zone it contains.
  for (const [value, label] of pairs.sort(
    (a, b) => b[0].length - a[0].length,
  )) {
    text = text.split(value).join(label);
  }
  process.stdout.write(text);
} else {
  console.error('usage: config-identifiers.mjs mask|redact');
  process.exit(2);
}
