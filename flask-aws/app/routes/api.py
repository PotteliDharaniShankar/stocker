"""REST API blueprint for the Flask STOCKER backend."""
import uuid
from functools import wraps
from flask import Blueprint, jsonify, request, session
from .services.market_data import MarketDataService
from .services.trading import (
    calculate_weighted_average_cost,
    calculate_realized_pnl,
    validate_buy_order,
    validate_sell_order,
)

api_bp = Blueprint("api", __name__)
market_service = MarketDataService()


def login_required(fn):
    @wraps(fn)
    def wrapper(*args, **kwargs):
        if "user_id" not in session:
            return jsonify({"error": "Authentication required."}), 401
        return fn(*args, **kwargs)
    return wrapper


@api_bp.get("/stocks")
def get_stocks():
    query = request.args.get("q", "").strip()
    stocks = market_service.list_stocks(query=query)
    return jsonify({"stocks": stocks, "meta": market_service.meta()})


@api_bp.get("/stocks/<symbol>")
def get_stock_detail(symbol: str):
    stock = market_service.get_quote(symbol)
    if not stock:
        return jsonify({"error": f"Stock '{symbol}' not found."}), 404
    return jsonify({"stock": stock, "meta": market_service.meta()})


@api_bp.post("/trade/validate")
@login_required
def validate_order():
    body = request.get_json(silent=True) or {}
    side = str(body.get("side", "BUY")).upper()
    symbol = str(body.get("symbol", "")).upper()
    qty = int(body.get("quantity", 0) or 0)
    stock = market_service.get_quote(symbol)
    if not stock:
        return jsonify({"error": "Unknown stock symbol."}), 404

    if side == "BUY":
        ok, err, total = validate_buy_order(float(body.get("balance", 0)), stock["current_price"], qty)
        return jsonify({"valid": ok, "error": err, "total": total, "idempotency_key": str(uuid.uuid4())})
    if side == "SELL":
        ok, err, total = validate_sell_order(int(body.get("owned_qty", 0)), stock["current_price"], qty)
        return jsonify({"valid": ok, "error": err, "total": total, "idempotency_key": str(uuid.uuid4())})
    return jsonify({"error": "Invalid order side."}), 400
