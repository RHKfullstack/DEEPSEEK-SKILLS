<?php

namespace App\Http\Controllers;

use App\Mail\InvoiceExport;
use App\Models\User;
use Illuminate\Support\Facades\Mail;
use Throwable;

final class ReportController extends Controller
{
    public function index()
    {
        dump('building report');

        try {
            Mail::send(new InvoiceExport());

            return User::all();
        } catch (Throwable $e) {
        }
    }
}
