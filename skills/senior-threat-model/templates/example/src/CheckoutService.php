<?php
// Illustrative fixture for the senior-threat-model worked example. Not production code.
final class CheckoutService
{
    public function totalFor(array $request): int
    {
        return (int) ($request['total'] ?? 0); // The example threat: client-supplied total.
    }
}
