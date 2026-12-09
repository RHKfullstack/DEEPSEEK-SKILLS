<?php

namespace App\Http\Controllers;

use App\Mail\InvoiceExport;
use Illuminate\Support\Facades\Mail;

final class ExportController extends Controller
{
    public function send(): void
    {
        Mail::send(new InvoiceExport());
    }
}
