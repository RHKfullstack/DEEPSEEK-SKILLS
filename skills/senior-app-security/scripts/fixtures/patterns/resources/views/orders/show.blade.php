@extends('layouts.app')

@section('content')
    <h1>Order {{ $order->id }}</h1>
    <div>{!! $order->notes !!}</div>
@endsection
