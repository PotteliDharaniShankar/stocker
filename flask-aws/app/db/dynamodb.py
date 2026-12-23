"""DynamoDB transactional repository for STOCKER (uses IAM role credentials)."""
from decimal import Decimal
from datetime import datetime, timezone
import uuid
import boto3
from boto3.dynamodb.conditions import Key


def _to_decimal(val: float) -> Decimal:
    return Decimal(str(round(val, 2)))


class DynamoDBRepository:
    def __init__(self, region: str = "ap-south-1", prefix: str = "stocker_"):
        self.dynamodb = boto3.resource("dynamodb", region_name=region)
        self.client = boto3.client("dynamodb", region_name=region)
        self.users_table_name = f"{prefix}users"
        self.wallets_table_name = f"{prefix}wallets"
        self.stocks_table_name = f"{prefix}stocks"
        self.holdings_table_name = f"{prefix}holdings"
        self.transactions_table_name = f"{prefix}transactions"
        self.watchlists_table_name = f"{prefix}watchlists"

        self.users = self.dynamodb.Table(self.users_table_name)
        self.wallets = self.dynamodb.Table(self.wallets_table_name)
        self.stocks = self.dynamodb.Table(self.stocks_table_name)
        self.holdings = self.dynamodb.Table(self.holdings_table_name)
        self.transactions = self.dynamodb.Table(self.transactions_table_name)
        self.watchlists = self.dynamodb.Table(self.watchlists_table_name)

    def create_user_with_wallet(self, user_id: str, email: str, full_name: str, password_hash: str) -> None:
        now = datetime.now(timezone.utc).isoformat()
        self.client.transact_write_items(
            TransactItems=[
                {
                    "Put": {
                        "TableName": self.users_table_name,
                        "Item": {
                            "user_id": {"S": user_id},
                            "email": {"S": email.lower()},
                            "full_name": {"S": full_name},
                            "password_hash": {"S": password_hash},
                            "role": {"S": "USER"},
                            "created_at": {"S": now},
                        },
                        "ConditionExpression": "attribute_not_exists(user_id)",
                    }
                },
                {
                    "Put": {
                        "TableName": self.wallets_table_name,
                        "Item": {
                            "user_id": {"S": user_id},
                            "balance": {"N": "100000.00"},
                            "initial_balance": {"N": "100000.00"},
                            "realized_pnl": {"N": "0.00"},
                            "updated_at": {"S": now},
                        },
                        "ConditionExpression": "attribute_not_exists(user_id)",
                    }
                },
            ]
        )

    def execute_buy_transaction(
        self,
        user_id: str,
        symbol: str,
        quantity: int,
        unit_price: float,
        idempotency_key: str,
    ) -> dict:
        if quantity <= 0:
            raise ValueError("Quantity must be positive.")

        total_amount = round(quantity * unit_price, 2)
        now = datetime.now(timezone.utc).isoformat()
        tx_id = f"ORD-{uuid.uuid4().hex[:8].upper()}"

        holding = self.holdings.get_item(Key={"user_id": user_id, "symbol": symbol}).get("Item")
        existing_qty = int(holding["quantity"]) if holding else 0
        existing_avg = float(holding["average_buy_price"]) if holding else 0.0
        new_qty = existing_qty + quantity
        new_avg = round(((existing_qty * existing_avg) + total_amount) / new_qty, 2)

        self.client.transact_write_items(
            ClientRequestToken=idempotency_key,
            TransactItems=[
                {
                    "Update": {
                        "TableName": self.wallets_table_name,
                        "Key": {"user_id": {"S": user_id}},
                        "UpdateExpression": "SET balance = balance - :amt, updated_at = :now",
                        "ConditionExpression": "balance >= :amt",
                        "ExpressionAttributeValues": {
                            ":amt": {"N": str(_to_decimal(total_amount))},
                            ":now": {"S": now},
                        },
                    }
                },
                {
                    "Put": {
                        "TableName": self.holdings_table_name,
                        "Item": {
                            "user_id": {"S": user_id},
                            "symbol": {"S": symbol},
                            "quantity": {"N": str(new_qty)},
                            "average_buy_price": {"N": str(_to_decimal(new_avg))},
                            "updated_at": {"S": now},
                        },
                    }
                },
                {
                    "Put": {
                        "TableName": self.transactions_table_name,
                        "Item": {
                            "user_id": {"S": user_id},
                            "created_at_tx_id": {"S": f"{now}#{tx_id}"},
                            "tx_id": {"S": tx_id},
                            "type": {"S": "BUY"},
                            "symbol": {"S": symbol},
                            "quantity": {"N": str(quantity)},
                            "price": {"N": str(_to_decimal(unit_price))},
                            "total_amount": {"N": str(_to_decimal(total_amount))},
                            "idempotency_key": {"S": idempotency_key},
                        },
                    }
                },
            ],
        )
        return {"tx_id": tx_id, "symbol": symbol, "quantity": quantity, "total_amount": total_amount}

    def execute_sell_transaction(
        self,
        user_id: str,
        symbol: str,
        quantity: int,
        unit_price: float,
        idempotency_key: str,
    ) -> dict:
        if quantity <= 0:
            raise ValueError("Quantity must be positive.")

        holding = self.holdings.get_item(Key={"user_id": user_id, "symbol": symbol}).get("Item")
        if not holding or int(holding["quantity"]) < quantity:
            raise ValueError("Insufficient shares owned to execute sell order.")

        existing_qty = int(holding["quantity"])
        avg_buy = float(holding["average_buy_price"])
        proceeds = round(quantity * unit_price, 2)
        realized = round((unit_price - avg_buy) * quantity, 2)
        remaining = existing_qty - quantity
        now = datetime.now(timezone.utc).isoformat()
        tx_id = f"ORD-{uuid.uuid4().hex[:8].upper()}"

        holding_op = (
            {
                "Delete": {
                    "TableName": self.holdings_table_name,
                    "Key": {"user_id": {"S": user_id}, "symbol": {"S": symbol}},
                    "ConditionExpression": "quantity = :expected",
                    "ExpressionAttributeValues": {":expected": {"N": str(existing_qty)}},
                }
            }
            if remaining == 0
            else {
                "Update": {
                    "TableName": self.holdings_table_name,
                    "Key": {"user_id": {"S": user_id}, "symbol": {"S": symbol}},
                    "UpdateExpression": "SET quantity = :rem, updated_at = :now",
                    "ConditionExpression": "quantity >= :qty",
                    "ExpressionAttributeValues": {
                        ":rem": {"N": str(remaining)},
                        ":qty": {"N": str(quantity)},
                        ":now": {"S": now},
                    },
                }
            }
        )

        self.client.transact_write_items(
            ClientRequestToken=idempotency_key,
            TransactItems=[
                {
                    "Update": {
                        "TableName": self.wallets_table_name,
                        "Key": {"user_id": {"S": user_id}},
                        "UpdateExpression": "SET balance = balance + :amt, realized_pnl = realized_pnl + :pnl, updated_at = :now",
                        "ExpressionAttributeValues": {
                            ":amt": {"N": str(_to_decimal(proceeds))},
                            ":pnl": {"N": str(_to_decimal(realized))},
                            ":now": {"S": now},
                        },
                    }
                },
                holding_op,
                {
                    "Put": {
                        "TableName": self.transactions_table_name,
                        "Item": {
                            "user_id": {"S": user_id},
                            "created_at_tx_id": {"S": f"{now}#{tx_id}"},
                            "tx_id": {"S": tx_id},
                            "type": {"S": "SELL"},
                            "symbol": {"S": symbol},
                            "quantity": {"N": str(quantity)},
                            "price": {"N": str(_to_decimal(unit_price))},
                            "total_amount": {"N": str(_to_decimal(proceeds))},
                            "realized_pnl": {"N": str(_to_decimal(realized))},
                            "idempotency_key": {"S": idempotency_key},
                        },
                    }
                },
            ],
        )
        return {"tx_id": tx_id, "symbol": symbol, "quantity": quantity, "realized_pnl": realized}

    def list_transactions(self, user_id: str) -> list[dict]:
        resp = self.transactions.query(
            KeyConditionExpression=Key("user_id").eq(user_id),
            ScanIndexForward=False,
        )
        return resp.get("Items", [])
