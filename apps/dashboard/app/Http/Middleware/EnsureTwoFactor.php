<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class EnsureTwoFactor
{
    public function handle(Request $request, Closure $next): Response
    {
        $user = $request->user();
        if (! $user) {
            return $next($request);
        }
        if ($request->routeIs('logout', 'verification.*', 'two-factor.*')) {
            return $next($request);
        }
        if (! $user->hasVerifiedEmail()) {
            return redirect()->route('verification.notice');
        }
        if ($user->requiresTwoFactor() && ! $user->totp_confirmed_at) {
            return redirect()->route('two-factor.setup');
        }
        if ($user->requiresTwoFactor() && ! $request->session()->get('two_factor_passed')) {
            return redirect()->route('two-factor.challenge');
        }

        return $next($request);
    }
}
