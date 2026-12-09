<?php

namespace App\Jobs;

use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldBeUnique;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;

/**
 * Fixture source for the senior-background-jobs inventory gate.
 * A scheduled task: the overlap guard is what the E-CRON-OVERLAP check proves.
 */
class RebuildIndex implements ShouldQueue, ShouldBeUnique
{
    use Dispatchable, InteractsWithQueue, Queueable;

    public int $tries = 1;

    public int $timeout = 900;

    public int $uniqueFor = 1800;

    public function handle(): void
    {
        // Rebuilds the search index from source.
    }

    public function failed(\Throwable $e): void
    {
        report($e);
    }
}
