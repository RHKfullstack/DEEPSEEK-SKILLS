<?php

namespace App\Jobs;

use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;

/**
 * Fixture source for the senior-background-jobs inventory gate.
 * One attempt with a failure handler: the attempt budget is 1, so the handler
 * is the only thing that keeps a failed send from disappearing.
 */
class SendReceipt implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable;

    public int $tries = 1;

    public int $timeout = 30;

    public function handle(): void
    {
        // The receipts table unique key on order_id is the delivery guard.
    }

    public function failed(\Throwable $e): void
    {
        report($e);
    }
}
