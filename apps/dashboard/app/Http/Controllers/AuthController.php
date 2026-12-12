<?php

namespace App\Http\Controllers;

use App\Models\Account;
use App\Models\AlertChannel;
use App\Models\Subscription;
use App\Models\User;
use App\Support\Crypto;
use App\Support\QrSvg;
use App\Support\RecoveryCodes;
use App\Support\Totp;
use Illuminate\Auth\Events\Registered;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Password;
use Illuminate\Support\Str;
use Inertia\Inertia;

class AuthController extends Controller
{
    public function loginForm()
    {
        return Inertia::render('Auth/Login');
    }

    public function login(Request $request)
    {
        $data = $request->validate([
            'email' => ['required', 'email'],
            'password' => ['required', 'string'],
        ]);
        $user = User::query()->where('email', $data['email'])->first();
        if (! $user || ! Hash::check($data['password'], $user->password)) {
            return back()->withErrors(['email' => 'Those credentials were not recognised.']);
        }
        if ($user->totp_confirmed_at) {
            $request->session()->put('pending_user_id', $user->id);

            return redirect()->route('two-factor.challenge');
        }
        Auth::login($user);
        $request->session()->regenerate();

        return redirect()->intended('/app');
    }

    public function registerForm()
    {
        return Inertia::render('Auth/Register');
    }

    public function register(Request $request)
    {
        $data = $request->validate([
            'name' => ['required', 'string', 'max:80'],
            'account' => ['required', 'string', 'max:80'],
            'email' => ['required', 'email', 'max:160', 'unique:users,email'],
            'password' => ['required', 'string', 'min:10', 'confirmed'],
        ]);
        $user = DB::transaction(function () use ($data) {
            $account = Account::query()->create(['name' => $data['account'], 'plan_code' => 'free', 'status' => 'active']);
            $user = User::query()->create([
                'account_id' => $account->id,
                'name' => $data['name'],
                'email' => $data['email'],
                'password' => $data['password'],
                'role' => 'owner',
            ]);
            Subscription::query()->create(['account_id' => $account->id, 'plan_code' => 'free', 'status' => 'active']);
            AlertChannel::query()->create([
                'account_id' => $account->id,
                'channel' => 'email',
                'target' => $user->email,
                'rules' => ['usage' => true, 'attacks' => true],
                'enabled' => true,
            ]);

            return $user;
        });
        event(new Registered($user));
        Auth::login($user);

        return redirect()->route('verification.notice');
    }

    public function verifyNotice()
    {
        return Inertia::render('Auth/Verify');
    }

    public function verify(Request $request, string $id, string $hash)
    {
        $user = User::query()->findOrFail($id);
        if (! hash_equals(sha1($user->email), $hash)) {
            abort(403);
        }
        if (! $user->hasVerifiedEmail()) {
            $user->markEmailAsVerified();
        }
        Auth::login($user);

        return redirect()->route('two-factor.setup');
    }

    public function resend(Request $request)
    {
        $request->user()?->sendEmailVerificationNotification();

        return back()->with('success', 'Verification email sent.');
    }

    public function twoFactorSetup(Request $request)
    {
        $user = $request->user();
        if ($user->totp_confirmed_at && $user->totp_secret_enc) {
            return redirect('/app');
        }
        $secret = $request->session()->get('totp_pending');
        if (! is_string($secret)) {
            $secret = Totp::secret();
            $request->session()->put('totp_pending', $secret);
        }
        $uri = Totp::provisioningUri($secret, $user->email, (string) config('app.name'));

        // The QR is an SVG rendered here. The otpauth URI itself is not sent as text.
        return Inertia::render('Auth/TwoFactor', [
            'qr' => QrSvg::render($uri, 240),
            'secret' => $secret,
            'secretGrouped' => QrSvg::group($secret),
            'account' => $user->email,
            'issuer' => (string) config('app.name'),
        ]);
    }

    public function twoFactorConfirm(Request $request)
    {
        $data = $request->validate(
            ['code' => ['required', 'string', 'max:20']],
            ['code.required' => 'Enter the 6-digit code from your authenticator app.'],
        );
        $secret = (string) $request->session()->get('totp_pending');
        if ($secret === '' || ! Totp::verify($secret, $data['code'])) {
            return back()->withErrors(['code' => 'That code didn\'t match. Codes change every 30 seconds, so enter the newest one and check your phone\'s clock is set automatically.']);
        }
        $codes = RecoveryCodes::generate();
        $request->user()->update([
            'totp_secret_enc' => Crypto::encrypt($secret, 'totp'),
            'totp_confirmed_at' => now(),
            'recovery_codes' => RecoveryCodes::hash($codes),
        ]);
        $request->session()->forget('totp_pending');
        $request->session()->put('two_factor_passed', true);
        $request->session()->put('recovery_codes_plain', $codes);
        $request->session()->put('recovery_codes_reason', 'setup');

        return redirect()->route('two-factor.recovery');
    }

    /** Recovery codes are shown once, right after setup or regeneration. */
    public function recoveryCodes(Request $request)
    {
        $codes = $request->session()->get('recovery_codes_plain');
        if (! is_array($codes) || $codes === []) {
            return redirect('/app');
        }

        return Inertia::render('Auth/RecoveryCodes', [
            'codes' => array_values($codes),
            'reason' => (string) $request->session()->get('recovery_codes_reason', 'setup'),
            'account' => $request->user()->email,
        ]);
    }

    public function recoveryCodesSaved(Request $request)
    {
        if (! $request->boolean('saved')) {
            return back()->withErrors(['saved' => 'Tick the box to confirm you saved the codes.']);
        }
        $request->session()->forget(['recovery_codes_plain', 'recovery_codes_reason']);

        return redirect('/app')->with('success', 'Two-factor authentication is set up.');
    }

    public function challengeForm(Request $request)
    {
        if (! $request->session()->has('pending_user_id') && ! $request->user()) {
            return redirect()->route('login');
        }

        return Inertia::render('Auth/Challenge');
    }

    public function challenge(Request $request)
    {
        $data = $request->validate(
            ['code' => ['required', 'string', 'max:40']],
            ['code.required' => 'Enter the 6-digit code from your authenticator app, or a recovery code.'],
        );
        $userId = $request->session()->get('pending_user_id', $request->user()?->id);
        $user = User::query()->findOrFail($userId);
        if (! $user->totp_secret_enc || ! $user->totp_confirmed_at) {
            // 2FA was reset. Sign in again so the setup page can run.
            $request->session()->forget('pending_user_id');

            return redirect()->route('login')->with('success', 'Two-factor authentication was reset. Sign in to set it up again.');
        }
        $secret = Crypto::decrypt((string) $user->totp_secret_enc, 'totp');
        $ok = Totp::verify($secret, $data['code']);
        if (! $ok) {
            $hashes = $user->recovery_codes ?? [];
            $index = array_search(hash('sha256', strtolower(trim($data['code']))), $hashes, true);
            if ($index === false) {
                return back()->withErrors(['code' => 'That code didn\'t match. Enter the newest 6-digit code from your authenticator app, or use one of your recovery codes.']);
            }
            unset($hashes[$index]);
            $user->update(['recovery_codes' => array_values($hashes)]);
        }
        Auth::login($user);
        $request->session()->regenerate();
        $request->session()->forget('pending_user_id');
        $request->session()->put('two_factor_passed', true);

        return redirect()->intended('/app');
    }

    public function forgotForm()
    {
        return Inertia::render('Auth/Forgot');
    }

    public function forgot(Request $request)
    {
        $request->validate(['email' => ['required', 'email']]);
        Password::sendResetLink($request->only('email'));

        return back()->with('success', 'If that inbox is registered, a reset link is on its way.');
    }

    public function resetForm(Request $request, string $token)
    {
        return Inertia::render('Auth/Reset', ['token' => $token, 'email' => $request->query('email')]);
    }

    public function reset(Request $request)
    {
        $request->validate([
            'token' => ['required'],
            'email' => ['required', 'email'],
            'password' => ['required', 'string', 'min:10', 'confirmed'],
        ]);
        $status = Password::reset($request->only('email', 'password', 'password_confirmation', 'token'), function (User $user, string $password): void {
            $user->forceFill(['password' => $password])->save();
        });

        return $status === Password::PASSWORD_RESET
            ? redirect()->route('login')->with('success', 'Password updated.')
            : back()->withErrors(['email' => __($status)]);
    }

    public function logout(Request $request)
    {
        Auth::logout();
        $request->session()->invalidate();
        $request->session()->regenerateToken();

        return redirect('/');
    }
}
