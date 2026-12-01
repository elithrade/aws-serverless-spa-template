# Serverless SPA template for AWS

A React single-page app served from S3 through CloudFront, with an API on API Gateway and Lambda. CDK deploys everything, including DNS records and TLS certificates.

## Architecture

```
                        app.example.com
 Browser ──HTTPS──▶ CloudFront ──────────────────────────────▶ S3 bucket (private, OAC)
                     │  default behavior:                         index.html, assets
                     │   - CloudFront Function rewrites
                     │     /some/route to /index.html
                     │   - response headers policy (HSTS etc.)
                     │
                     │  /api/* behavior (not cached)
                     └──────────▶ api.example.com ──▶ API Gateway (HTTP API)
                                                        │  optional JWT authorizer
                                                        ▼
                                                      Lambda (Node.js 24, arm64)
```

It deploys three stacks:

| Stack                     | Region      | Contents                                                                                               |
| ------------------------- | ----------- | ------------------------------------------------------------------------------------------------------ |
| `<app>-<env>-certificate` | us-east-1   | ACM certificate for the SPA domain (CloudFront only accepts us-east-1 certificates)                    |
| `<app>-<env>-service`     | your region | HTTP API, custom domain and certificate, Lambda, log group, Route 53 record, optional health check     |
| `<app>-<env>-spa`         | your region | S3 bucket, CloudFront distribution and function, response headers policy, A/AAAA records, asset upload |

CloudFormation passes the certificate ARN from us-east-1 to the SPA stack with `Fn::GetStackOutput`, so there's no custom resource or SSM parameter in between.

## Repository layout

```
cdk/              CDK app (TypeScript, run with tsx)
  config/         per-environment config; example.json is committed, the rest are gitignored
  src/            stacks and the config loader
  test/           template assertions
lambda/service/   API Lambda; CDK bundles src/index.ts with esbuild
spa/              Vite + React 19 + Material UI 9
```

npm workspaces tie the three packages together. You need Node.js 24 or later.

## Development

```sh
npm install
npm test            # all packages
npm run lint
npm run typecheck
```

Run the SPA locally:

```sh
cp spa/.env.example spa/.env.local   # set API_PROXY_TARGET to a deployed API, or leave it unset
npm run dev -w spa
```

The Vite dev server proxies `/api/*` to `API_PROXY_TARGET`, the same path CloudFront forwards in production, so the app needs no API URL at build time.

### Adding an API route

1. Write a handler in `lambda/service/src/` that matches `AsyncRouteHandler`.
2. Add it to the `routes` map in `lambda/service/src/index.ts` under its route key, such as `POST /api/items`.
3. Add the same route to the `HttpApi` in `cdk/src/ServiceStack.ts`. Routes under `/api/` are reachable through CloudFront.

## Deployment

### Prerequisites

- Node.js 24 or later.
- AWS CLI v2, to sign in. CDK reads the credentials it stores. Follow the [AWS CLI install guide](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html), which also covers verifying the download's signature. On Linux x86_64 without sudo:

  ```sh
  curl -fsSLo awscliv2.zip https://awscli.amazonaws.com/awscli-exe-linux-x86_64.zip
  unzip -q awscliv2.zip
  ./aws/install --install-dir ~/.local/aws-cli --bin-dir ~/.local/bin
  aws --version
  ```

- Credentials for the account you deploy to. With IAM Identity Center (SSO):

  ```sh
  aws configure sso              # creates a named profile
  export AWS_PROFILE=<profile>
  aws sso login                  # again whenever the session expires
  ```

  With access keys, run `aws configure` instead. Check which account you're signed in to with `aws sts get-caller-identity`.

- A Route 53 public hosted zone in that account, for a domain that resolves on the internet. ACM validates the certificates by adding DNS records to it, and both domain names must be inside it. To list your zones with their IDs:

  ```sh
  aws route53 list-hosted-zones \
    --query 'HostedZones[?Config.PrivateZone==`false`].[Name,Id]' --output table
  ```

### Configure

```sh
cp cdk/config/example.json cdk/config/dev.json
```

| Field                      | Meaning                                                                                                                                                                                                                   |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `account`, `region`        | Where the bucket, API and Lambda go                                                                                                                                                                                       |
| `appName`, `environment`   | Stack name prefix: `<appName>-<environment>-…`                                                                                                                                                                            |
| `removalPolicy`            | `destroy` deletes the bucket and logs on `cdk destroy`; `retain` keeps them. Use `retain` for production.                                                                                                                 |
| `hostedZone.name`          | Your hosted zone, e.g. `example.com`                                                                                                                                                                                      |
| `hostedZone.id`            | Optional. With it set, synth skips the zone lookup and runs without AWS credentials.                                                                                                                                      |
| `spa.domainName`           | e.g. `app.example.com`                                                                                                                                                                                                    |
| `spa.priceClass`           | `PriceClass_100` (North America and Europe), `PriceClass_200` or `PriceClass_All`                                                                                                                                         |
| `spa.certificateArn`       | Optional. ARN of an existing us-east-1 ACM certificate for `spa.domainName`. When set, the certificate stack is skipped and nothing deploys to us-east-1, which suits accounts whose policies block CloudFormation there. |
| `service.domainName`       | e.g. `api.example.com`                                                                                                                                                                                                    |
| `service.logRetentionDays` | Lambda log retention; must be a CloudWatch Logs retention value (1, 3, 5, 7, 14, 30, 60, 90, …)                                                                                                                           |
| `service.auth`             | Optional. `{ "issuer": "https://…/", "audience": ["…"] }` puts a JWT authorizer on `/api/time`, and the Lambda then also requires a `Member` role claim.                                                                  |
| `service.latencyRouting`   | Optional. `{ "healthCheck": true }` switches the API record to latency-based routing with a Route 53 health check, for running the service in several regions behind one name.                                            |

Every file in `cdk/config/` except `example.json` is gitignored, so account IDs and domain names stay out of the repository. So does `cdk.context.json`, where CDK caches lookups.

### Bootstrap

CDK needs its bootstrap stack in your region and in us-east-1, once per account. After writing your config file:

```sh
npm run build -w spa
npm run bootstrap -w cdk -- -c env=dev
```

This bootstraps every account and region the app uses.

### Deploy

```sh
npm run deploy -- -c env=dev
```

This builds the SPA, bundles the Lambda, and deploys all three stacks in order. The first deploy takes about 5 to 10 minutes, mostly waiting for certificate validation and the CloudFront distribution. To preview changes first, run `npm run synth -- -c env=dev` or `npm run diff -w cdk -- -c env=dev`.

### Check the deployment

- `https://<spa.domainName>` loads the app, and the green banner shows the API server time.
- A deep link such as `https://<spa.domainName>/some/route` loads the app after a refresh instead of returning an S3 error.
- `curl -sI https://<spa.domainName>` shows `strict-transport-security: max-age=63072000; includeSubDomains; preload`.
- `curl https://<spa.domainName>/api/missing` returns the API's JSON 404, not `index.html`.
- With `service.auth` set, `curl https://<spa.domainName>/api/time` returns 401, and the same request with a valid token carrying the `Member` role returns the time.

### Tear down

```sh
npm run destroy -- -c env=dev
```

With `removalPolicy: "retain"`, the S3 bucket and log group survive and must be deleted by hand.
