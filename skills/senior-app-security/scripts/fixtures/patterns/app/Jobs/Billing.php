<?php

namespace App\Jobs;

use Illuminate\Support\Facades\Log;

class Billing
{
    public function charge($request)
    {
        Log::info('charge attempted', ['password' => $request->input('password')]);
    }
}
