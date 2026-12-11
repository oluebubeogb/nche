<?php

namespace App\Http\Controllers;

use App\Models\User;
use App\Support\Audit;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Str;
use Inertia\Inertia;

class TeamController extends Controller
{
    public function index(Request $request)
    {
        abort_unless($request->user()->role === 'owner', 403);

        return Inertia::render('Team/Index', [
            'members' => User::query()->where('account_id', $request->user()->account_id)->get(['id', 'name', 'email', 'role', 'totp_confirmed_at']),
        ]);
    }

    public function store(Request $request)
    {
        abort_unless($request->user()->role === 'owner', 403);
        $data = $request->validate([
            'name' => ['required', 'string', 'max:80'],
            'email' => ['required', 'email', 'max:160', 'unique:users,email'],
            'role' => ['required', 'in:admin,viewer'],
        ]);
        $password = Str::password(16);
        $member = User::query()->create([
            'account_id' => $request->user()->account_id,
            'name' => $data['name'],
            'email' => $data['email'],
            'password' => $password,
            'role' => $data['role'],
            'email_verified_at' => now(),
        ]);
        Mail::raw("You were added to {$request->user()->account->name}. Temporary password: {$password}\nSign in and, if you are an admin, turn on two-factor authentication.", function ($message) use ($member): void {
            $message->to($member->email)->subject('You have access');
        });
        Audit::write($request->user(), 'team.add', $member->id);

        return back()->with('success', 'Teammate added. A temporary password was emailed.');
    }
}
