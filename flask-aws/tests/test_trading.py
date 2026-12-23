"""Unit tests for STOCKER Flask trading logic."""
from app.services.trading import (
    calculate_realized_pnl,
    calculate_weighted_average_cost,
    validate_buy_order,
    validate_sell_order,
)


def test_buy_validation_approves_within_balance():
    ok, err, total = validate_buy_order(100000.0, 2500.0, 10)
    assert ok is True
    assert err is None
    assert total == 25000.0


def test_buy_validation_blocks_overdraft():
    ok, err, _ = validate_buy_order(5000.0, 2500.0, 3)
    assert ok is False
    assert "Insufficient" in (err or "")


def test_sell_validation_blocks_oversell():
    ok, err, _ = validate_sell_order(4, 1500.0, 5)
    assert ok is False
    assert "hold 4" in (err or "")


def test_weighted_average_cost_and_realized_pnl():
    avg = calculate_weighted_average_cost(10, 1000.0, 10, 1200.0)
    assert avg == 1100.0
    assert calculate_realized_pnl(avg, 1250.0, 5) == 750.0
