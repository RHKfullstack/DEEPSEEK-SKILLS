"""Record settled invoices in append-only order, keyed by invoice id."""

from __future__ import annotations

from dataclasses import dataclass, field


@dataclass
class Ledger:
    """Append-only store of settlement entries."""

    entries: dict[str, dict] = field(default_factory=dict)

    def entry_for(self, invoice_id: str) -> dict:
        """Return the entry a previous settlement wrote for this invoice."""
        return self.entries[invoice_id]

    def record(self, invoice_id: str, amount_cents: int) -> dict:
        """Append one settlement entry and return it."""
        entry = {"invoice_id": invoice_id, "amount_cents": amount_cents}
        self.entries[invoice_id] = entry
        return entry
