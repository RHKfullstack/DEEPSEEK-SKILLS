<?php

namespace App\Http\Controllers\Admin;

use App\Models\AuditLog;
use App\Models\User;
use Illuminate\Http\Request;

class RoleController extends Controller
{
    public function update(Request $request, User $user)
    {
        $data = $request->validate([
            'role' => ['required', 'string', 'in:admin,editor'],
        ]);
        $user->assignRole($data['role']);
        AuditLog::create([
            'actor_id' => $request->user()->id,
            'action' => 'role.update',
            'subject_id' => $user->id,
        ]);

        return response()->json(['ok' => true]);
    }
}
