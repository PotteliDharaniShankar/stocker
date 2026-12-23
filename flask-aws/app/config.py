"""Application configuration with optional AWS SSM Parameter Store loading."""
import os
import secrets
import boto3
from botocore.exceptions import BotoCoreError, ClientError


def _load_ssm_parameters(prefix: str, region: str) -> dict[str, str]:
    if not prefix or os.getenv("FLASK_ENV") != "production":
        return {}
    try:
        ssm = boto3.client("ssm", region_name=region)
        params: dict[str, str] = {}
        paginator = ssm.get_paginator("get_parameters_by_path")
        for page in paginator.paginate(Path=prefix, WithDecryption=True):
            for item in page.get("Parameters", []):
                key = item["Name"].split("/")[-1].upper()
                params[key] = item["Value"]
        return params
    except (BotoCoreError, ClientError):
        return {}


class Config:
    AWS_REGION = os.getenv("AWS_REGION", "ap-south-1")
    _ssm = _load_ssm_parameters(os.getenv("SSM_PREFIX", ""), AWS_REGION)

    SECRET_KEY = os.getenv("SECRET_KEY") or _ssm.get("SECRET_KEY") or secrets.token_hex(32)
    FLASK_ENV = os.getenv("FLASK_ENV", "development")
    DATA_BACKEND = os.getenv("DATA_BACKEND", "local")  # "local" | "dynamodb"
    DYNAMODB_TABLE_PREFIX = os.getenv("DYNAMODB_TABLE_PREFIX", "stocker_")
    AUTH_BACKEND = os.getenv("AUTH_BACKEND", "local")  # "local" | "cognito"
    COGNITO_USER_POOL_ID = os.getenv("COGNITO_USER_POOL_ID") or _ssm.get("COGNITO_USER_POOL_ID", "")
    COGNITO_CLIENT_ID = os.getenv("COGNITO_CLIENT_ID") or _ssm.get("COGNITO_CLIENT_ID", "")
    STOCK_API_PROVIDER = os.getenv("STOCK_API_PROVIDER") or _ssm.get("STOCK_API_PROVIDER", "")
    STOCK_API_KEY = os.getenv("STOCK_API_KEY") or _ssm.get("STOCK_API_KEY", "")
    S3_ASSET_BUCKET = os.getenv("S3_ASSET_BUCKET", "")
    ENABLE_CLOUDWATCH_LOGS = os.getenv("ENABLE_CLOUDWATCH_LOGS", "false").lower() == "true"
    CLOUDWATCH_LOG_GROUP = os.getenv("CLOUDWATCH_LOG_GROUP", "/aws/elasticbeanstalk/stocker/app")

    SESSION_COOKIE_HTTPONLY = True
    SESSION_COOKIE_SAMESITE = "Lax"
    SESSION_COOKIE_SECURE = FLASK_ENV == "production"
    WTF_CSRF_ENABLED = True
    INITIAL_VIRTUAL_BALANCE = 100000.0
