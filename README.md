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

  If you sign in to the AWS console with an email and password (no SSO), `aws login --region <your-region>` hands that console session to the CLI. Add `--remote` when no browser can open, as in WSL or over SSH. With access keys, run `aws configure` instead. Check which account you're signed in to with `aws sts get-caller-identity`.

- A Route 53 public hosted zone in that account, for a domain that resolves on the internet. ACM validates the certificates by adding DNS records to it, and both domain names must be inside it. To list your zones with their IDs:

  ```sh
  aws route53 list-hosted-zones \
    --query 'HostedZones[?Config.PrivateZone==`false`].[Name,Id]' --output table
  ```

#### Using a domain registered elsewhere

If your domain's DNS lives with another provider (Cloudflare, GoDaddy and so on), delegate one subdomain to Route 53 and leave the rest of the domain where it is:

```sh
aws route53 create-hosted-zone --name aws.yourdomain.com \
  --caller-reference "$(date +%s)" \
  --query '{Id:HostedZone.Id,NS:DelegationSet.NameServers}'
```

At your DNS provider, add four `NS` records named `aws`, one for each name server in the output. Once `aws.yourdomain.com` resolves to those name servers, use it as `hostedZone.name`, with names like `app.aws.yourdomain.com` and `api.aws.yourdomain.com`.

### Accounts created with the current AWS sign-up

AWS accounts created through the standard sign-up are now _projects_. Each project is an account inside an organization that AWS manages for you, pinned to one home region chosen from your contact address: `us-east-2`, `eu-north-1` or `ap-southeast-2`. To see your project's region, go to [AWS Settings](https://settings.aws.com) → Projects → Additional info. A service control policy blocks CloudFormation in every other region. That includes us-east-1, where the certificate stack deploys. (See [AWS Regions for your projects](https://docs.aws.amazon.com/accounts/latest/reference/project-regions.html).)

ACM in us-east-1 still works through the API, so request the CloudFront certificate with the CLI and pass its ARN in `spa.certificateArn`. The template then skips the certificate stack and deploys everything to your home region.

```sh
ZONE_ID=<hosted zone id>
DOMAIN=app.aws.yourdomain.com

ARN=$(aws acm request-certificate --region us-east-1 \
  --domain-name "$DOMAIN" --validation-method DNS \
  --query CertificateArn --output text)

# ACM takes a few seconds to produce the validation record.
sleep 10
read -r NAME VALUE < <(aws acm describe-certificate --region us-east-1 \
  --certificate-arn "$ARN" \
  --query 'Certificate.DomainValidationOptions[0].ResourceRecord.[Name,Value]' \
  --output text)

aws route53 change-resource-record-sets --hosted-zone-id "$ZONE_ID" \
  --change-batch "{\"Changes\":[{\"Action\":\"UPSERT\",\"ResourceRecordSet\":{\"Name\":\"$NAME\",\"Type\":\"CNAME\",\"TTL\":300,\"ResourceRecords\":[{\"Value\":\"$VALUE\"}]}}]}"

aws acm wait certificate-validated --region us-east-1 --certificate-arn "$ARN"
echo "$ARN"
```

Set `region` to your home region and `spa.certificateArn` to the printed ARN.

The "Activate advanced features" option in AWS Settings lifts the region limit by making you the organization's administrator. AWS says the change can't be reversed, so the `spa.certificateArn` route is the lighter option for this template.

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

CDK needs its bootstrap stack in your region and in us-east-1, once per account. With `spa.certificateArn` set, it only needs your region. After writing your config file:

```sh
npm run build -w spa
npm run bootstrap -w cdk -- -c env=dev
```

This bootstraps every account and region the app uses.

### Deploy

```sh
npm run deploy -- -c env=dev
```

This builds the SPA, bundles the Lambda, and deploys the stacks in order: all three, or two with `spa.certificateArn` set. The first deploy takes about 5 to 10 minutes, mostly waiting for certificate validation and the CloudFront distribution. To preview changes first, run `npm run synth -- -c env=dev` or `npm run diff -w cdk -- -c env=dev`.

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

`cdk destroy` doesn't remove what you created with the CLI. Delete the certificate with `aws acm delete-certificate --region us-east-1 --certificate-arn <arn>`. To delete a hosted zone, first remove its records other than NS and SOA, then run `aws route53 delete-hosted-zone --id <zone id>`. If you delegated a subdomain, also remove the NS records at your DNS provider.

## Continuous deployment

`.github/workflows/ci.yml` deploys from GitHub Actions without storing AWS keys. GitHub gives each job a short-lived OIDC token, and AWS exchanges it for temporary credentials for one IAM role.

- **Pull requests** from this repository: after `checks` passes, the `cdk diff (dev)` job posts what a merge would change as a PR comment, with account and domain names redacted. It uses a role that can only assume CDK's read-only lookup role.
- **Push to `main`**: after `checks` passes, the `deploy (dev)` job waits for approval in the `dev` environment, then runs `npm run deploy -- -c env=dev`.

The deploy jobs rebuild `cdk/config/dev.json` from a secret, and they mask every account ID and domain name from it in the public logs.

### One-time setup

Run these with credentials for the target account. Set `ACCOUNT` and `REPO` (`owner/name`) first. The commands use `${VAR}` braces because zsh treats `$VAR:e` as a modifier.

1. Create the GitHub OIDC provider in IAM (skip this if the account already has one):

   ```sh
   aws iam create-open-id-connect-provider \
     --url https://token.actions.githubusercontent.com --client-id-list sts.amazonaws.com
   ```

2. Create two roles. Each one trusts a single GitHub environment and may only assume CDK's bootstrap roles. Save this as `trust.json`, replacing `<ACCOUNT>`, `<REPO>` and `<ENV>`:

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       {
         "Effect": "Allow",
         "Principal": {
           "Federated": "arn:aws:iam::<ACCOUNT>:oidc-provider/token.actions.githubusercontent.com"
         },
         "Action": "sts:AssumeRoleWithWebIdentity",
         "Condition": {
           "StringEquals": {
             "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
             "token.actions.githubusercontent.com:sub": "repo:<REPO>:environment:<ENV>"
           }
         }
       }
     ]
   }
   ```

   | Role            | `<ENV>`    | Bootstrap roles it may assume (`arn:aws:iam::<ACCOUNT>:role/cdk-hnb659fds-<name>-role-<ACCOUNT>-*`) |
   | --------------- | ---------- | --------------------------------------------------------------------------------------------------- |
   | `github-deploy` | `dev`      | `deploy`, `file-publishing`, `image-publishing`, `lookup`                                           |
   | `github-diff`   | `dev-diff` | `lookup`                                                                                            |

   ```sh
   aws iam create-role --role-name github-deploy --assume-role-policy-document file://trust.json
   aws iam put-role-policy --role-name github-deploy --policy-name assume-cdk-roles \
     --policy-document file://permissions.json
   ```

   Here `permissions.json` allows `sts:AssumeRole` on the bootstrap role ARNs from the table. Repeat both commands for `github-diff` with its own files.

3. Create the GitHub environments. In **Settings → Environments**, create `dev`, add yourself as a required reviewer, and limit deployment branches to `main`. Then create `dev-diff` with no protection rules.

4. Add the secrets and variable to both environments:

   ```sh
   for env in dev dev-diff; do
     role=$([ "${env}" = dev ] && echo github-deploy || echo github-diff)
     gh secret set AWS_ROLE_ARN --env "${env}" --body "arn:aws:iam::${ACCOUNT}:role/${role}"
     gh secret set CDK_CONFIG_JSON --env "${env}" < cdk/config/dev.json
     gh variable set AWS_REGION --env "${env}" --body ap-southeast-2
   done
   ```

The role ARN and the config are stored as secrets, even though neither is a password, because GitHub masks secrets in the logs of a public repository.

## Troubleshooting

- **"Your account must be verified before you can add new CloudFront resources"**: AWS restricts CloudFront on some new accounts. Open a free support case (Account and billing → Account), paste the error and its request ID, and deploy again once AWS confirms. The failed stack rolls back cleanly, and CDK replaces it on the next deploy.
- **`SSL: no alternative certificate subject name matches` right after the first deploy**: a new API Gateway custom domain takes a minute or two to serve its certificate everywhere. Wait and retry.
- **CloudFormation `AccessDenied` with "explicit deny in a service control policy"**: the account is limited to certain regions. See [Accounts created with the current AWS sign-up](#accounts-created-with-the-current-aws-sign-up).
