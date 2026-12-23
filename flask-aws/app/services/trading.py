"""Server-side trading validation and P&L calculations for STOCKER Flask backend."""


def validate_buy_order(balance: float, unit_price: float, quantity: int) -> tuple[bool, str | None, float]:
    if not isinstance(quantity, int) or quantity <= 0:
        return False, "Quantity must be a positive whole number.", 0.0
    if unit_price <= 0:
        return False, "Invalid stock price.", 0.0
    total = round(unit_price * quantity, 2)
    if total > round(balance, 2):
        return False, f"Insufficient balance. Order requires ₹{total:,.2f}.", total
    return True, None, total


def validate_sell_order(owned_qty: int, unit_price: float, quantity: int) -> tuple[bool, str | None, float]:
    if not isinstance(quantity, int) or quantity <= 0:
        return False, "Quantity must be a positive whole number.", 0.0
    if owned_qty <= 0:
        return False, "You do not own any shares of this stock.", 0.0
    if quantity > owned_qty:
        return False, f"Cannot sell {quantity} shares; you hold {owned_qty}.", 0.0
    return True, None, round(unit_price * quantity, 2)


def calculate_weighted_average_cost(existing_qty: int, existing_avg: float, buy_qty: int, buy_price: float) -> float:
    total_qty = existing_qty + buy_qty
    if total_qty <= 0:
        return 0.0
    return round(((existing_qty * existing_avg) + (buy_qty * buy_price)) / total_qty, 2)


def calculate_realized_pnl(avg_buy_price: float, sell_price: float, sell_qty: int) -> float:
    return round((sell_price - avg_buy_price) * sell_qty, 2)
