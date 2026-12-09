<?php

namespace App\Http\Controllers;

use App\Models\Order;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;

class OrderController extends Controller
{
    public function index()
    {
        return Order::all();
    }

    public function show(Order $order)
    {
        return view('orders.show', ['order' => $order]);
    }

    public function store(Request $request)
    {
        $order = Order::create($request->all());

        return response()->json($order, 201);
    }

    public function upload(Request $request)
    {
        $path = $request->file('receipt')->store('receipts');

        return response()->json(['path' => $path]);
    }

    public function scrape(Request $request)
    {
        return Http::get($request->input('url'))->body();
    }

    public function search(Request $request)
    {
        $term = $request->input('term');

        return DB::select("select * from orders where note = '$term'");
    }
}
