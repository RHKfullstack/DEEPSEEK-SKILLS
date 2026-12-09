<?php
// Illustrative fixture for the senior-threat-model worked example. Not production code.
return [
    'POST /checkout' => ['CheckoutController', 'store'],
    'POST /gateway/webhook' => ['WebhookHandler', 'handle'],
];
