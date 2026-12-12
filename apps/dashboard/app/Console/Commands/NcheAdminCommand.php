<?php

namespace App\Console\Commands;

use App\Models\Account;
use App\Models\AlertChannel;
use App\Models\Subscription;
use App\Models\User;
use App\Support\Crypto;
use App\Support\QrSvg;
use App\Support\RecoveryCodes;
use App\Support\Totp;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;

class NcheAdminCommand extends Command
{
    protected $signature = 'nche:admin {--email=} {--password=} {--name=Oluebube Ogbonnaya} {--with-totp : Set up the authenticator now and print a terminal QR code and recovery codes}';

    protected $description = 'Create the first owner. By default 2FA is set up with a QR code at first web login; --with-totp sets it up here instead';

    public function handle(): int
    {
        $email = (string) ($this->option('email') ?: $this->ask('Email'));
        $password = (string) ($this->option('password') ?: $this->secret('Password'));
        $name = (string) $this->option('name');
        if (User::query()->where('email', $email)->exists()) {
            $this->error('That email is already registered.');

            return 1;
        }
        $withTotp = (bool) $this->option('with-totp');
        $secret = $withTotp ? Totp::secret() : null;
        $codes = $withTotp ? RecoveryCodes::generate() : [];
        DB::transaction(function () use ($email, $password, $name, $secret, $codes, $withTotp): void {
            $account = Account::query()->create(['name' => $name, 'plan_code' => 'pro', 'status' => 'active']);
            User::query()->create([
                'account_id' => $account->id,
                'name' => $name,
                'email' => $email,
                'password' => $password,
                'role' => 'owner',
                'email_verified_at' => now(),
                'totp_secret_enc' => $withTotp ? Crypto::encrypt((string) $secret, 'totp') : null,
                'totp_confirmed_at' => $withTotp ? now() : null,
                'recovery_codes' => $withTotp ? RecoveryCodes::hash($codes) : null,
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
        if (! $withTotp) {
            $this->line('Two-factor authentication is not set up yet. Sign in on the dashboard:');
            $this->line('the QR setup page opens, then the recovery codes screen. Nothing secret is printed here.');

            return 0;
        }
        $uri = Totp::provisioningUri((string) $secret, $email, (string) config('app.name'));
        $this->newLine();
        $this->line('Scan this QR code with your authenticator app:');
        $this->output->write(QrSvg::terminal($uri));
        $this->line("Can't scan? Enter this key manually (time-based, account {$email}):");
        $this->line('  '.QrSvg::group((string) $secret));
        $this->newLine();
        $this->warn('Recovery codes. Save these now: they are shown only once and each works one time.');
        foreach ($codes as $code) {
            $this->line('  '.$code);
        }
        $this->newLine();
        return 0;
    }
}
