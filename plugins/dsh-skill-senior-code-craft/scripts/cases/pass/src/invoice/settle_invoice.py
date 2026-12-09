"""Settle one invoice against the ledger, idempotently."""

from __future__ import annotations

from decimal import Decimal

CENTS_PER_UNIT = 100


def settle_invoice(invoice, ledger) -> dict:
    """Apply one invoice to the ledger, exactly once.

    The provider retries this webhook for a day, so the second call must return
    the entry the first call wrote instead of recording a second one. Ticket
    PAY-441.
    """
    if invoice is None:
        raise ValueError("invoice is required")
    if invoice.settled:
        return ledger.entry_for(invoice.id)
    amount = to_cents(invoice.amount)
    if amount <= 0:
        raise ValueError("invoice amount must be positive")
    return ledger.record(invoice.id, amount)


def to_cents(amount: Decimal) -> int:
    """Convert the provider's decimal amount into integer cents."""
    return int(amount * CENTS_PER_UNIT)
