<?php

declare(strict_types=1);

namespace App\Http\Controllers;

use App\Http\Requests\StoreInvoiceRequest;
use App\Jobs\SendInvoiceEmail;
use App\Models\Invoice;
use App\Services\InvoiceTotals;
use Illuminate\Http\JsonResponse;

final class InvoiceController extends Controller
{
    public function __construct(private readonly InvoiceTotals $totals)
    {
    }

    public function index(): JsonResponse
    {
        $invoices = Invoice::query()
            ->select(['id', 'number', 'total_cents', 'status'])
            ->where('user_id', $this->userId())
            ->orderByDesc('id')
            ->paginate(perPage: 25);

        return response()->json($invoices);
    }

    public function store(StoreInvoiceRequest $request): JsonResponse
    {
        $invoice = DB::transaction(function () use ($request): Invoice {
            $invoice = Invoice::create($request->validated());
            $this->totals->recalculate($invoice);

            return $invoice;
        });

        SendInvoiceEmail::dispatch($invoice->id);

        return response()->json(['id' => $invoice->id], 201);
    }

    private function userId(): int
    {
        return (int) auth()->id();
    }
}
