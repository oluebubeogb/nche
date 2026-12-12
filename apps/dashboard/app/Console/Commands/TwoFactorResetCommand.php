<?php

namespace App\Console\Commands;

use App\Models\User;
use Illuminate\Console\Command;

class TwoFactorResetCommand extends Command
{
    protected $signature = 'nche:2fa-reset {--email= : The user whose authenticator should be reset} {--force : Skip the confirmation prompt}';

    protected $description = 'Clear a user\'s authenticator secret, confirmation and recovery codes so they set up 2FA again at next login';

    public function handle(): int
    {
        $email = (string) ($this->option('email') ?: $this->ask('Email'));
        $user = User::query()->where('email', $email)->first();
        if (! $user) {
            $this->error('No user with that email.');

            return 1;
        }
        if (! $this->option('force') && ! $this->confirm("Reset two-factor authentication for {$user->email}? The current authenticator entry and all recovery codes stop working.")) {
            $this->line('Nothing changed.');

            return 1;
        }
        $user->forceFill([
            'totp_secret_enc' => null,
            'totp_confirmed_at' => null,
            'recovery_codes' => null,
        ])->save();

        $this->info("Two-factor authentication reset for {$user->email}.");
        if ($user->requiresTwoFactor()) {
            $this->line('At the next sign-in, the password opens the QR setup page, then the recovery codes screen.');
        } else {
            $this->line('This role does not require two-factor authentication.');
        }
        $this->line('Remove the old entry from the authenticator app too.');

        return 0;
    }
}
