<?php

namespace App\Http\Controllers;

use App\Http\Requests\StoreOrderRequest;
use App\Models\Order;
use Illuminate\Http\Request;

class OrderController extends Controller
{
    public function index(Request $request)
    {
        $orders = Order::query()
            ->where('tenant_id', $request->user()->tenant_id)
            ->latest()
            ->paginate(25);

        return response()->json($orders);
    }

    public function store(StoreOrderRequest $request)
    {
        $this->authorize('create', Order::class);
        $order = Order::create($request->validated());

        return response()->json($order, 201);
    }

    public function show(Request $request, Order $order)
    {
        $this->authorize('view', $order);

        return response()->json($order);
    }

    public function upload(Request $request, Order $order)
    {
        $this->authorize('update', $order);
        $request->validate([
            'receipt' => 'required|file|mimes:jpg,png,pdf|max:2048',
        ]);
        $path = $request->file('receipt')->store('receipts');

        return response()->json(['path' => $path]);
    }
}
