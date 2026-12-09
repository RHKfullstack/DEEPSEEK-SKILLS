<?php

namespace App\Http\Controllers;

use App\Models\Invoice;
use Illuminate\Http\Request;

class InvoiceController extends Controller
{
    public function index()
    {
        return Invoice::all();
    }

    public function create()
    {
        return view('invoices.create');
    }

    public function store(Request $request)
    {
        return Invoice::create($request->all());
    }

    public function show(Invoice $invoice)
    {
        return response()->json($invoice);
    }

    public function edit(Invoice $invoice)
    {
        return view('invoices.edit', ['invoice' => $invoice]);
    }

    public function update(Request $request, Invoice $invoice)
    {
        $invoice->update($request->all());
    }

    public function destroy(Invoice $invoice)
    {
        $invoice->delete();
    }
}
