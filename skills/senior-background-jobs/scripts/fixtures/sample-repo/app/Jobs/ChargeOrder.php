<?php

namespace App\Jobs;

use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldBeUnique;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;

/**
 * Fixture source for the senior-background-jobs inventory gate.
 * Not executable application code: it exists so `--repo` can verify that the
 * `file` and `line` a review cites actually contain the class it names.
 */
class ChargeOrder implements ShouldQueue, ShouldBeUnique
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries = 3;

    public int $timeout = 60;

    public array $backoff = [10, 60, 300];

    public int $uniqueFor = 300;

    public function __construct(public int $orderId)
    {
    }

    public function handle(): void
    {
        // The unique index on payments.order_id is the delivery guard.
    }

    public function failed(\Throwable $e): void
    {
        report($e);
    }
}
