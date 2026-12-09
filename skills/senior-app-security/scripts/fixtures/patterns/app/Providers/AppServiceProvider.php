<?php

namespace App\Providers;

use Illuminate\Support\Facades\Gate;
use Illuminate\Support\ServiceProvider;

class AppServiceProvider extends ServiceProvider
{
    public function boot()
    {
        Gate::before(function ($user) {
            if ($user->is_admin) {
                return true;
            }

            return null;
        });
    }
}
