<?php
// Illustrative fixture for the senior-threat-model worked example. Not production code.
final class CheckoutController
{
    public function store(): void
    {
        $total = (new CheckoutService())->totalFor($_POST);
        // Card fields arrive here and must never be logged or persisted.
        (new GatewayClient())->charge($total, $_POST['card']);
    }
}
