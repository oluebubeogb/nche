<?php

namespace Tests\Feature;

use App\Models\Account;
use App\Models\Subscription;
use App\Models\User;
use App\Support\Crypto;
use App\Support\QrSvg;
use App\Support\RecoveryCodes;
use App\Support\Totp;
use Database\Seeders\DatabaseSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Inertia\Testing\AssertableInertia as Assert;
use Tests\TestCase;

class TwoFactorTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(DatabaseSeeder::class);
    }

    public function test_setup_page_has_a_local_qr_and_the_grouped_secret_but_no_visible_uri(): void
    {
        $user = $this->ownerWithoutTwoFactor();

        $response = $this->actingAs($user)->get('/two-factor/setup');
        $response->assertOk();
        $response->assertInertia(fn (Assert $page) => $page
            ->has('qr')
            ->has('secret')
            ->has('secretGrouped')
            ->missing('uri')
            ->where('account', $user->email));

        $props = $response->viewData('page')['props'];
        $this->assertSame('Auth/TwoFactor', $response->viewData('page')['component']);
        $this->assertStringStartsWith('<svg', $props['qr']);
        $this->assertStringNotContainsString('otpauth://', $response->getContent());
        $this->assertSame(QrSvg::group($props['secret']), $props['secretGrouped']);
        $this->assertMatchesRegularExpression('/^([A-Z2-7]{4} )+[A-Z2-7]{1,4}$/', $props['secretGrouped']);
        $this->assertSame($props['secret'], str_replace(' ', '', $props['secretGrouped']));

        // Reloading keeps the same pending secret, so the scanned QR stays valid.
        $again = $this->actingAs($user)->get('/two-factor/setup')->viewData('page')['props'];
        $this->assertSame($props['secret'], $again['secret']);
    }

    public function test_confirming_setup_goes_to_the_recovery_codes_screen(): void
    {
        $user = $this->ownerWithoutTwoFactor();
        $secret = $this->actingAs($user)->get('/two-factor/setup')->viewData('page')['props']['secret'];

        $this->actingAs($user)->post('/two-factor/setup', ['code' => '000000'])
            ->assertSessionHasErrors('code');
        $this->assertNull($user->fresh()->totp_confirmed_at);

        $this->actingAs($user)->post('/two-factor/setup', ['code' => Totp::code($secret)])
            ->assertRedirect('/two-factor/recovery-codes');

        $user->refresh();
        $this->assertNotNull($user->totp_confirmed_at);
        $this->assertSame($secret, Crypto::decrypt((string) $user->totp_secret_enc, 'totp'));
        $this->assertCount(8, $user->recovery_codes);

        $page = $this->actingAs($user)->get('/two-factor/recovery-codes');
        $page->assertOk()->assertInertia(fn (Assert $p) => $p->has('codes', 8));
        $this->assertSame('Auth/RecoveryCodes', $page->viewData('page')['component']);
        $codes = $page->viewData('page')['props']['codes'];
        $this->assertSame(RecoveryCodes::hash($codes), $user->recovery_codes);

        // Continuing needs the "I've saved them" confirmation.
        $this->actingAs($user)->post('/two-factor/recovery-codes', ['saved' => false])->assertSessionHasErrors('saved');
        $this->actingAs($user)->post('/two-factor/recovery-codes', ['saved' => true])->assertRedirect('/app');
        $this->actingAs($user)->get('/two-factor/recovery-codes')->assertRedirect('/app');
    }

    public function test_challenge_accepts_a_recovery_code_once(): void
    {
        [$user, $secret] = $this->ownerWithTwoFactor();
        $codes = RecoveryCodes::generate();
        $user->update(['recovery_codes' => RecoveryCodes::hash($codes)]);

        $this->post('/login', ['email' => $user->email, 'password' => 'correct-horse'])->assertRedirect('/two-factor');
        $this->get('/two-factor')->assertOk()->assertInertia(fn (Assert $p) => $p);
        $this->post('/two-factor', ['code' => $codes[0]])->assertRedirect('/app');
        $this->assertCount(7, $user->fresh()->recovery_codes);

        $this->post('/logout');
        $this->post('/login', ['email' => $user->email, 'password' => 'correct-horse']);
        $this->post('/two-factor', ['code' => $codes[0]])->assertSessionHasErrors('code');
        $this->post('/two-factor', ['code' => Totp::code($secret)])->assertRedirect('/app');
    }

    public function test_admin_command_leaves_two_factor_for_the_web_setup_by_default(): void
    {
        $this->artisan('nche:admin', ['--email' => 'owner@example.test', '--password' => 'a-long-password-1'])
            ->expectsOutputToContain('Owner created.')
            ->doesntExpectOutputToContain('Authenticator secret')
            ->assertExitCode(0);

        $user = User::query()->where('email', 'owner@example.test')->firstOrFail();
        $this->assertNull($user->totp_secret_enc);
        $this->assertNull($user->totp_confirmed_at);

        $this->post('/login', ['email' => 'owner@example.test', 'password' => 'a-long-password-1'])->assertRedirect('/app');
        $this->get('/app')->assertRedirect('/two-factor/setup');
    }

    public function test_admin_command_with_totp_stores_hashed_recovery_codes_and_prints_a_qr(): void
    {
        $this->artisan('nche:admin', ['--email' => 'owner2@example.test', '--password' => 'a-long-password-1', '--with-totp' => true])
            ->expectsOutputToContain('Owner created.')
            ->expectsOutputToContain('Scan this QR code')
            ->expectsOutputToContain('Save these now')
            ->assertExitCode(0);

        $user = User::query()->where('email', 'owner2@example.test')->firstOrFail();
        $this->assertNotNull($user->totp_confirmed_at);
        $this->assertCount(8, $user->recovery_codes);
        foreach ($user->recovery_codes as $hash) {
            $this->assertMatchesRegularExpression('/^[0-9a-f]{64}$/', $hash);
        }
    }

    public function test_terminal_qr_is_drawn_with_block_characters(): void
    {
        $art = QrSvg::terminal('otpauth://totp/Nche:test?secret=JBSWY3DPEHPK3PXP');
        $this->assertStringContainsString("\u{2580}", $art);
        $this->assertGreaterThan(10, substr_count($art, "\n"));
    }

    public function test_reset_command_clears_two_factor_and_next_login_opens_setup(): void
    {
        [$user] = $this->ownerWithTwoFactor(['recovery_codes' => RecoveryCodes::hash(RecoveryCodes::generate())]);

        $this->artisan('nche:2fa-reset', ['--email' => $user->email])
            ->expectsConfirmation("Reset two-factor authentication for {$user->email}? The current authenticator entry and all recovery codes stop working.", 'no')
            ->assertExitCode(1);
        $this->assertNotNull($user->fresh()->totp_confirmed_at);

        $this->artisan('nche:2fa-reset', ['--email' => $user->email, '--force' => true])->assertExitCode(0);
        $user->refresh();
        $this->assertNull($user->totp_secret_enc);
        $this->assertNull($user->totp_confirmed_at);
        $this->assertNull($user->recovery_codes);

        $this->post('/login', ['email' => $user->email, 'password' => 'correct-horse'])->assertRedirect('/app');
        $this->get('/app')->assertRedirect('/two-factor/setup');
        $this->get('/two-factor/setup')->assertOk()->assertInertia(fn (Assert $p) => $p->has('qr'));
    }

    public function test_recovery_codes_command_replaces_old_codes(): void
    {
        $old = RecoveryCodes::generate();
        [$user] = $this->ownerWithTwoFactor(['recovery_codes' => RecoveryCodes::hash($old)]);

        $this->artisan('nche:recovery-codes', ['--email' => $user->email, '--force' => true])
            ->expectsOutputToContain('Save these now')
            ->assertExitCode(0);

        $fresh = $user->fresh()->recovery_codes;
        $this->assertCount(8, $fresh);
        $this->assertNotSame(RecoveryCodes::hash($old), $fresh);
        foreach ($old as $code) {
            $this->assertNotContains(hash('sha256', $code), $fresh);
        }
    }

    public function test_dashboard_regenerates_recovery_codes_only_with_the_current_totp_code(): void
    {
        $old = RecoveryCodes::generate();
        [$user, $secret] = $this->ownerWithTwoFactor(['recovery_codes' => RecoveryCodes::hash($old)]);
        $session = ['two_factor_passed' => true];

        $this->actingAs($user)->withSession($session)->get('/app/security')
            ->assertOk()
            ->assertInertia(fn (Assert $p) => $p->where('twoFactorOn', true)->where('recoveryLeft', 8));

        $this->actingAs($user)->withSession($session)->post('/app/security/recovery-codes', ['code' => '000000'])
            ->assertSessionHasErrors('code');
        $this->assertSame(RecoveryCodes::hash($old), $user->fresh()->recovery_codes);

        $this->actingAs($user)->withSession($session)->post('/app/security/recovery-codes', ['code' => Totp::code($secret)])
            ->assertRedirect('/two-factor/recovery-codes');
        $fresh = $user->fresh()->recovery_codes;
        $this->assertCount(8, $fresh);
        $this->assertNotSame(RecoveryCodes::hash($old), $fresh);

        $this->actingAs($user)->withSession($session)->get('/two-factor/recovery-codes')
            ->assertInertia(fn (Assert $p) => $p->where('reason', 'regenerated')->has('codes', 8));
    }

    private function ownerWithoutTwoFactor(): User
    {
        $account = Account::query()->create(['name' => 'Test Co', 'plan_code' => 'free', 'status' => 'active']);
        Subscription::query()->create(['account_id' => $account->id, 'plan_code' => 'free', 'status' => 'active']);

        return User::query()->create([
            'account_id' => $account->id,
            'name' => 'Test Owner',
            'email' => 'setup'.random_int(1, 99999).'@example.test',
            'password' => 'correct-horse',
            'role' => 'owner',
            'email_verified_at' => now(),
        ]);
    }

    /** @return array{0: User, 1: string} */
    private function ownerWithTwoFactor(array $extra = []): array
    {
        $user = $this->ownerWithoutTwoFactor();
        $secret = Totp::secret();
        $user->forceFill(array_merge([
            'totp_secret_enc' => Crypto::encrypt($secret, 'totp'),
            'totp_confirmed_at' => now(),
        ], $extra))->save();

        return [$user->fresh(), $secret];
    }
}
