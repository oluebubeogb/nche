<?php

namespace App\Console\Commands;

use App\Models\Account;
use App\Models\AlertChannel;
use App\Models\Subscription;
use App\Models\User;
use App\Support\Crypto;
use App\Support\Totp;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;

class NcheAdminCommand extends Command
{
    protected $signature = 'nche:admin {--email=} {--password=} {--name=Oluebube Ogbonnaya}';

    protected $description = 'Create the first owner and print a one-time authenticator secret';

    public function handle(): int
    {
        $email = (string) ($this->option('email') ?: $this->ask('Email'));
        $password = (string) ($this->option('password') ?: $this->secret('Password'));
        $name = (string) $this->option('name');
        if (User::query()->where('email', $email)->exists()) {
            $this->error('That email is already registered.');

            return 1;
        }
        $secret = Totp::secret();
        DB::transaction(function () use ($email, $password, $name, $secret): void {
            $account = Account::query()->create(['name' => $name, 'plan_code' => 'pro', 'status' => 'active']);
            User::query()->create([
                'account_id' => $account->id,
                'name' => $name,
                'email' => $email,
                'password' => $password,
                'role' => 'owner',
                'email_verified_at' => now(),
                'totp_secret_enc' => Crypto::encrypt($secret, 'totp'),
                'totp_confirmed_at' => now(),
            ]);
            Subscription::query()->create([
                'account_id' => $account->id,
                'plan_code' => 'pro',
                'status' => 'active',
                'current_period_end' => now()->addYear(),
                'grace_until' => now()->addYear()->addDays((int) config('nche.grace_days', 5)),
            ]);
            AlertChannel::query()->create([
                'account_id' => $account->id,
                'channel' => 'email',
                'target' => $email,
                'rules' => ['usage' => true, 'attacks' => true],
                'enabled' => true,
            ]);
        });
        $this->info('Owner created.');
        $this->line('Authenticator secret (shown once): '.$secret);
        $this->line('Current code: '.Totp::code($secret));

        return 0;
    }
}
