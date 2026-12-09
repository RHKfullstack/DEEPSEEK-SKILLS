<?php

declare(strict_types=1);

namespace App\Services;

use App\Models\Invoice;
use Illuminate\Support\Facades\Log;

final class InvoiceWriter
{
    public function persist(Invoice $invoice, array $attributes): void
    {
        $invoice->fill($attributes)->save();

        Log::info('invoice persisted', ['invoice' => $invoice->id]);
    }
}
