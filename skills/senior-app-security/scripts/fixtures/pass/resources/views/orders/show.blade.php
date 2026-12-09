@extends('layouts.app')

@section('content')
    <h1>Order {{ $order->id }}</h1>
    <p>{{ $order->note }}</p>
@endsection
