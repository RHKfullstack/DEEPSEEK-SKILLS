<?php

declare(strict_types=1);

namespace App\Services;

use App\Models\Invoice;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use RuntimeException;

final class InvoiceTotals
{
    public function recalculate(Invoice $invoice): void
    {
        $response = Http::timeout(5)
            ->retry(2, 200)
            ->post(config('services.tax.url'), ['total' => $invoice->total_cents]);

        if ($response->failed()) {
            Log::warning('tax service declined the total', [
                'invoice' => $invoice->id,
                'status' => $response->status(),
            ]);

            throw new RuntimeException("tax service declined the total for invoice {$invoice->id}");
        }

        $invoice->update(['tax_cents' => (int) $response->json('tax_cents')]);
    }
}
