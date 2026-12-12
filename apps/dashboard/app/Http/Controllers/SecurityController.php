<?php

namespace App\Http\Controllers;

use App\Support\Audit;
use App\Support\Crypto;
use App\Support\RecoveryCodes;
use App\Support\Totp;
use Illuminate\Http\Request;
use Inertia\Inertia;

class SecurityController extends Controller
{
    public function show(Request $request)
    {
        $user = $request->user();

        return Inertia::render('Security/Index', [
            'twoFactorOn' => (bool) ($user->totp_confirmed_at && $user->totp_secret_enc),
            'recoveryLeft' => count($user->recovery_codes ?? []),
            'recoveryTotal' => RecoveryCodes::COUNT,
        ]);
    }

    /** New recovery codes, only after the current authenticator code. Old codes stop working. */
    public function regenerateRecoveryCodes(Request $request)
    {
        $user = $request->user();
        if (! $user->totp_confirmed_at || ! $user->totp_secret_enc) {
            return redirect()->route('two-factor.setup');
        }
        $data = $request->validate(
            ['code' => ['required', 'string', 'max:20']],
            ['code.required' => 'Enter the 6-digit code from your authenticator app.'],
        );
        $secret = Crypto::decrypt((string) $user->totp_secret_enc, 'totp');
        if (! Totp::verify($secret, $data['code'])) {
            return back()->withErrors(['code' => 'That code didn\'t match. Enter the newest 6-digit code from your authenticator app.']);
        }
        $codes = RecoveryCodes::generate();
        $user->update(['recovery_codes' => RecoveryCodes::hash($codes)]);
        Audit::write($user, 'recovery_codes.regenerated', $user->email);
        $request->session()->put('recovery_codes_plain', $codes);
        $request->session()->put('recovery_codes_reason', 'regenerated');

        return redirect()->route('two-factor.recovery');
    }
}
