<?php

namespace App\Console\Commands;

use Illuminate\Console\Command;

final class ShowConfig extends Command
{
    protected $signature = 'config:show';

    protected $description = 'Print the resolved locale for operator troubleshooting.';

    public function handle(): int
    {
        dump(config('app.locale'));

        return self::SUCCESS;
    }
}
