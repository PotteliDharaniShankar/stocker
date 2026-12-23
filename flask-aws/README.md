# STOCKER — Python Flask & AWS Deployment Guide

Educational cloud-based stock trading simulation designed for a six-member college project team and AWS Cloud Practitioner demonstrations.

> **Disclaimer**: No real money or actual brokerage orders are executed. Every user begins with **₹1,00,000** in virtual capital.

---

## Architecture Flow

```text
User Browser
    └── Amazon Cognito (Production Auth / JWT)
    └── AWS Elastic Beanstalk (Python Flask + Gunicorn)
            ├── Amazon DynamoDB (Users, Wallets, Stocks, Holdings, Transactions, Watchlists)
            ├── Amazon S3 (Static assets & media)
            ├── Amazon CloudWatch (Logs & alarms)
            └── AWS SSM Parameter Store (Encrypted secrets & API keys)
```

- **IAM Roles (Zero Hardcoded Keys)**: Attach `aws/iam_policy.json` to the Elastic Beanstalk EC2 instance profile so `boto3` obtains short-lived credentials automatically.
- **Atomic Transactions**: `app/db/dynamodb.py` uses DynamoDB `transact_write_items` with `ClientRequestToken` idempotency keys and `ConditionExpression` checks to prevent negative balances, overselling, and duplicate orders.

---

## Local Setup (Windows PowerShell)

```powershell
# 1. Navigate to the Flask + AWS folder
cd flask-aws

# 2. Create and activate a virtual environment
python -m venv .venv
.\.venv\Scripts\Activate.ps1

# 3. Install dependencies
pip install -r requirements.txt

# 4. Copy environment template and edit SECRET_KEY
Copy-Item .env.example .env

# 5. Run unit tests
pytest -v

# 6. Start the Flask development server
python application.py
```

Open `http://localhost:5000/api/health` to confirm `{"status": "ok"}`.

---

## Stage-by-Stage AWS Deployment (Windows PowerShell)

1. **Create DynamoDB Tables** (using `aws/dynamodb_tables.json` schemas):
   ```powershell
   aws dynamodb create-table --cli-input-json file://aws/dynamodb_table_users.json --region ap-south-1
   ```
   *(Create all 6 tables defined in `aws/dynamodb_tables.json` with `PAY_PER_REQUEST` billing.)*

2. **Attach IAM Policy**:
   Create an IAM policy from `aws/iam_policy.json` (replace `${AWS_REGION}`, `${AWS_ACCOUNT_ID}`, and `${S3_ASSET_BUCKET}`) and attach it to your Elastic Beanstalk EC2 instance role (`aws-elasticbeanstalk-ec2-role`).

3. **Store Secrets in SSM Parameter Store**:
   ```powershell
   aws ssm put-parameter --name "/stocker/prod/SECRET_KEY" --type "SecureString" --value "your-long-random-secret" --region ap-south-1
   aws ssm put-parameter --name "/stocker/prod/STOCK_API_KEY" --type "SecureString" --value "your-api-key" --region ap-south-1
   ```

4. **Deploy to AWS Elastic Beanstalk**:
   ```powershell
   pip install awsebcli
   eb init -p python-3.12 stocker-app --region ap-south-1
   eb create stocker-prod
   eb open
   ```

5. **Monitor with CloudWatch**:
   Enable log streaming in Elastic Beanstalk Configuration -> Software -> Log Streaming. Verify `/api/health` returns HTTP `200`.

---

## Testing Checklist

- Register a new user and verify wallet initializes at `₹1,00,000.00`.
- Attempt a buy order exceeding available balance and verify HTTP `400` rejection.
- Execute a valid buy, retry with the same `idempotency_key`, and confirm only one order is charged.
- Attempt selling more shares than owned and confirm rejection.
- Sell partial holdings and verify weighted average price and realized P&L updates.
