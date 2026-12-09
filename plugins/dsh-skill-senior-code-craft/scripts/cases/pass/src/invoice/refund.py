"""Refund a settled invoice without editing the ledger row that settled it."""

from __future__ import annotations

NEGATIVE_SIGN = -1


def refund_invoice(entry: dict | None, refunds) -> dict:
    """Append a negative entry for a settled invoice.

    The ledger is append-only, so a refund never mutates the original row and
    the two entries always reconcile.
    """
    if entry is None:
        raise ValueError("settled entry is required")
    if entry["amount_cents"] <= 0:
        raise ValueError("only a settled entry can be refunded")
    return refunds.append(entry["invoice_id"], NEGATIVE_SIGN * entry["amount_cents"])
