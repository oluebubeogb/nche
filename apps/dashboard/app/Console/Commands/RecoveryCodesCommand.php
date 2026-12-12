<?php

namespace App\Console\Commands;

use App\Models\User;
use App\Support\RecoveryCodes;
use Illuminate\Console\Command;

class RecoveryCodesCommand extends Command
{
    protected $signature = 'nche:recovery-codes {--email= : The user who gets new recovery codes} {--force : Skip the confirmation prompt}';

    protected $description = 'Generate new one-time recovery codes for a user and invalidate the old ones';

    public function handle(): int
    {
        $email = (string) ($this->option('email') ?: $this->ask('Email'));
        $user = User::query()->where('email', $email)->first();
        if (! $user) {
            $this->error('No user with that email.');

            return 1;
        }
        if (! $user->totp_confirmed_at || ! $user->totp_secret_enc) {
            $this->error('Two-factor authentication is not set up for that user. Recovery codes are created during setup.');

            return 1;
        }
        if (! $this->option('force') && ! $this->confirm("Replace the recovery codes for {$user->email}? All old recovery codes stop working.")) {
            $this->line('Nothing changed.');

            return 1;
        }
        $codes = RecoveryCodes::generate();
        $user->forceFill(['recovery_codes' => RecoveryCodes::hash($codes)])->save();

        $this->warn('New recovery codes. Save these now: they are shown only once and each works one time.');
        foreach ($codes as $code) {
            $this->line('  '.$code);
        }
        $this->line('The old recovery codes no longer work.');

        return 0;
    }
}
