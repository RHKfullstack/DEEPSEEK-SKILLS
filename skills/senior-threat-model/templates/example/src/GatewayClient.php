<?php
// Illustrative fixture for the senior-threat-model worked example. Not production code.
final class GatewayClient
{
    public function charge(int $amount, array $card): void
    {
        $key = require __DIR__ . '/../config/payments.php';
        // POST to the gateway with $key and the tokenised card.
    }
}
