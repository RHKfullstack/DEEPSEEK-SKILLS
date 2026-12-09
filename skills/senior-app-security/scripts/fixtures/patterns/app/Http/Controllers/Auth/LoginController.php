<?php

namespace App\Http\Controllers\Auth;

use App\Models\User;
use Illuminate\Http\Request;

class LoginController extends Controller
{
    public function login(Request $request)
    {
        $user = User::where('email', $request->input('email'))->first();
        $user->password = md5($request->input('password'));
        $user->save();

        return response()->json(['ok' => true]);
    }
}
