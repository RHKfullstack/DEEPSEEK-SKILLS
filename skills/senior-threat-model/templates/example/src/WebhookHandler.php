<?php
// Illustrative fixture for the senior-threat-model worked example. Not production code.
final class WebhookHandler
{
    public function handle(): void
    {
        // The example assumes this verifies the HMAC signature before decoding the body.
        $raw = file_get_contents('php://input');
        $signature = $_SERVER['HTTP_X_SIGNATURE'] ?? '';
    }
}
