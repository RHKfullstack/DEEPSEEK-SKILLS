<?php

namespace App\Http\Controllers\Admin;

use App\Models\User;
use Illuminate\Http\Request;

class RoleController extends Controller
{
    public function update(Request $request, User $user)
    {
        $user->assignRole($request->input('role'));

        return response()->json(['ok' => true]);
    }
}
