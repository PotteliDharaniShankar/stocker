"""Configurable market data provider with deterministic sample fallback."""
from datetime import datetime, timezone
import os
import requests

SAMPLE_STOCKS = [
    {"symbol": "TCS", "company_name": "Tata Consultancy Services Ltd", "sector": "Information Technology", "current_price": 3942.50, "previous_close": 3885.00},
    {"symbol": "RELIANCE", "company_name": "Reliance Industries Ltd", "sector": "Energy & Conglomerate", "current_price": 1284.75, "previous_close": 1273.05},
    {"symbol": "INFY", "company_name": "Infosys Ltd", "sector": "Information Technology", "current_price": 1864.20, "previous_close": 1876.20},
    {"symbol": "HDFCBANK", "company_name": "HDFC Bank Ltd", "sector": "Banking & Finance", "current_price": 1742.60, "previous_close": 1722.80},
    {"symbol": "ICICIBANK", "company_name": "ICICI Bank Ltd", "sector": "Banking & Finance", "current_price": 1296.40, "previous_close": 1286.35},
]


class MarketDataService:
    def __init__(self):
        self.provider = os.getenv("STOCK_API_PROVIDER", "").strip().lower()
        self.api_key = os.getenv("STOCK_API_KEY", "").strip()

    def meta(self) -> dict:
        if self.provider and self.api_key:
            return {
                "provider": self.provider,
                "mode": "delayed-live",
                "update_frequency": "15-minute delayed quotes",
                "disclaimer": "Educational simulation; external quotes fall back to sample data if rate-limited.",
            }
        return {
            "provider": "STOCKER Sample Feed",
            "mode": "simulated",
            "update_frequency": "Static sample quotes (configure STOCK_API_KEY for live delayed feed)",
            "disclaimer": "Simulated educational data only. No real-money brokerage quotes.",
        }

    def list_stocks(self, query: str = "") -> list[dict]:
        q = query.lower()
        return [
            s for s in SAMPLE_STOCKS
            if not q or q in s["symbol"].lower() or q in s["company_name"].lower()
        ]

    def get_quote(self, symbol: str) -> dict | None:
        sym = symbol.upper()
        if self.provider == "alphavantage" and self.api_key:
            try:
                resp = requests.get(
                    "https://www.alphavantage.co/query",
                    params={"function": "GLOBAL_QUOTE", "symbol": f"{sym}.BSE", "apikey": self.api_key},
                    timeout=5,
                )
                quote = resp.json().get("Global Quote", {})
                if "05. price" in quote:
                    return {
                        "symbol": sym,
                        "current_price": float(quote["05. price"]),
                        "previous_close": float(quote.get("08. previous close", quote["05. price"])),
                        "updated_at": datetime.now(timezone.utc).isoformat(),
                    }
            except requests.RequestException:
                pass
        return next((s for s in SAMPLE_STOCKS if s["symbol"] == sym), None)
