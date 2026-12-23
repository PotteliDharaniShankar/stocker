# STOCKER — AWS Elastic Beanstalk Deployment Checklist (`ap-south-1`)

This project runs the React production build (`dist/`) and the compiled Express API (`dist-server/server.js`) from the **same origin**. Do not deploy until you complete the prerequisites below.

## 1. Provision the 11 DynamoDB Tables
Deploy `infra/dynamodb/cloudformation.yaml` in **`ap-south-1`** (or apply `infra/dynamodb/tables.json`):
- All 11 tables use `BillingMode: PAY_PER_REQUEST`.
- `stocker_sessions` and `stocker_idempotency` enable TTL on `expires_at_epoch`.
- `DeletionPolicy: Retain` protects tables from accidental deletion.

## 2. Attach IAM Instance Profile (No Access Keys Needed)
Attach `infra/elasticbeanstalk/iam-role-policy.json` (replace `${AWS_ACCOUNT_ID}` with your AWS account ID) to the Elastic Beanstalk EC2 instance profile role (e.g., `aws-elasticbeanstalk-ec2-role`).
Never store `AWS_ACCESS_KEY_ID` or `AWS_SECRET_ACCESS_KEY` in frontend code or `VITE_*` variables.

## 3. Migrate Existing Data Safely (Read-Only Dry Run First)
```bash
# Preview counts without opening AWS or modifying data/stocker-db.json
npx tsx scripts/migrate-json-to-dynamodb.ts --dry-run

# Apply insert-only migration + automatic post-migration count verification
AWS_REGION=ap-south-1 DYNAMODB_TABLE_PREFIX=stocker_ \
  npx tsx scripts/migrate-json-to-dynamodb.ts --apply
```
Repeated runs use `attribute_not_exists(<pk>)` so newer production records are never overwritten.

## 4. Build Production Bundle Before Creating the EB Zip
```bash
npm ci
npm run build
```
This produces:
- `dist/` — compiled React SPA (public web root served by Express)
- `dist-server/server.js` — compiled Express server bundle (started by `Procfile`: `web: node dist-server/server.js`, kept outside `dist/` so server code is never served publicly)

## 5. Required Elastic Beanstalk Environment Properties
Set these in **Elastic Beanstalk Console → Configuration → Updates, monitoring, and logging → Environment properties**:
- `NODE_ENV=production`
- `AWS_REGION=ap-south-1`
- `DYNAMODB_TABLE_PREFIX=stocker_`
- `DATA_BACKEND=dynamodb` *(defaults to `json` in `.ebextensions/01_stocker.config` until you switch it here after migrating)*
- `ADMIN_PASSCODE=<strong secret>` *(optional override for admin login; never commit)*
- `STOCK_API_PROVIDER=` / `STOCK_API_KEY=` *(optional; blank uses simulated NSE/BSE sample data)*
- `PORT` is managed automatically by Elastic Beanstalk (`8080`).

## 6. Load Balancer, HTTPS & Health Checks
- **Liveness check**: `/api/health` (configured in `.ebextensions/01_stocker.config`; fast `200 OK` without querying DynamoDB on every ping).
- **Readiness check**: `/api/health/ready` (verifies live datastore connectivity; returns `503` if DynamoDB is unreachable or IAM permissions are missing).
- **HTTPS**: Attach an ACM TLS certificate to your ALB HTTPS (443) listener because session cookies are issued with `HttpOnly; Secure; SameSite=None; Partitioned`.
