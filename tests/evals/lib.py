"""The API client, the prices, and the budget that the evals share."""

import json
import os
from pathlib import Path

import anthropic

ROOT = Path(__file__).parent.parent.parent
OUT = ROOT / "tests/tmp/evals"

# Dollars per million tokens: input, output, cache read, cache write.
PRICES = {
    "claude-haiku-5-5": (0.10, 0.50, 0.01, 0.125),
    "claude-sonnet-5-5": (2, 10, 0.10, 2.5),
    "claude-opus-5-5": (4, 20, 0.20, 5),
}


class Budget:
    """Sums the cost of every API call in a ledger all runs share."""

    def __init__(self, limit):
        self.path = OUT / "ledger.jsonl"
        self.limit = limit
        self.spent = sum(json.loads(line)["cost"] for line in self.path.read_text().splitlines()) if self.path.exists() else 0

    def add(self, model, usage, label):
        cost = price(model, usage)
        self.spent += cost
        with self.path.open("a") as file:
            file.write(json.dumps({"label": label, "model": model, "cost": cost}) + "\n")
        return cost

    def check(self):
        if self.spent >= self.limit:
            raise SystemExit(f"Budget reached: ${self.spent:.2f} of ${self.limit:.2f}")


def price(model, usage):
    rates = PRICES[model]
    read, written = usage.cache_read_input_tokens or 0, usage.cache_creation_input_tokens or 0
    factor = 5 if "haiku" in model and usage.input_tokens + read + written > 100_000 else 1
    return factor * (usage.input_tokens * rates[0] + usage.output_tokens * rates[1] + read * rates[2] + written * rates[3]) / 1e6


def api_client():
    key = os.environ.get("ANTHROPIC_API_KEY") or next(
        line.split("=", 1)[1].strip().strip("\"'") for line in (ROOT / ".env").read_text().splitlines() if line.startswith("ANTHROPIC_API_KEY=")
    )
    return anthropic.AsyncAnthropic(api_key=key, max_retries=6, timeout=300)
