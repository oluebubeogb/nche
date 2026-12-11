<?php

namespace Tests\Feature;

use App\Billing\ProviderHttp;
use App\Billing\ProviderResponse;
use App\Models\Account;
use App\Models\ApiKey;
use App\Models\Payment;
use App\Models\Plan;
use App\Models\Subscription;
use App\Models\User;
use App\Support\Crypto;
use App\Support\Totp;
use Database\Seeders\DatabaseSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Mail;
use Tests\TestCase;

class DashboardFlowTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(DatabaseSeeder::class);
    }

    public function test_registration_starts_on_the_free_plan(): void
    {
        $response = $this->post('/register', [
            'name' => 'Ada Lovelace',
            'account' => 'Ada Labs',
            'email' => 'ada@example.test',
            'password' => 'correct-horse',
            'password_confirmation' => 'correct-horse',
        ]);
        $response->assertRedirect('/email/verify');
        $user = User::query()->where('email', 'ada@example.test')->first();
        $this->assertNotNull($user);
        $this->assertSame('free', $user->account->plan_code);
        $this->assertTrue(\Illuminate\Support\Facades\Hash::check('correct-horse', $user->password));
    }

    public function test_owner_can_create_a_site_a_key_and_a_rule(): void
    {
        $user = $this->owner();
        $this->actingAs($user)->withSession(['two_factor_passed' => true])
            ->post('/app/sites', ['name' => 'Iroko', 'fail_mode' => 'open'])
            ->assertRedirect();
        $site = $user->account->sites()->first();
        $this->assertNotNull($site);
        $this->assertDatabaseHas('site_messages', ['site_id' => $site->id, 'key' => 'block.title']);

        $created = $this->actingAs($user)->withSession(['two_factor_passed' => true])
            ->post("/app/sites/{$site->id}/keys");
        $created->assertSessionHas('secret');
        $secret = $created->getSession()->get('secret');
        $key = ApiKey::query()->where('site_id', $site->id)->first();
        $this->assertSame(hash('sha256', $secret), $key->secret_hash);
        $this->assertSame($secret, Crypto::decrypt($key->secret_enc, 'api_secret'));

        $this->actingAs($user)->withSession(['two_factor_passed' => true])
            ->post("/app/sites/{$site->id}/rules", ['template' => 'ai'])
            ->assertRedirect();
        $this->assertDatabaseHas('rules', ['site_id' => $site->id, 'type' => 'ua']);

        $this->actingAs($user)->withSession(['two_factor_passed' => true])
            ->post("/app/sites/{$site->id}/panic")
            ->assertRedirect();
        $this->assertNotNull($site->fresh()->panic_locked_at);
    }

    public function test_paystack_webhook_rejects_a_bad_signature_and_credits_once(): void
    {
        $this->fakePayments();
        $user = $this->owner();
        $payment = Payment::query()->create([
            'account_id' => $user->account_id,
            'provider' => 'paystack',
            'provider_reference' => 'ref_test',
            'amount_kobo' => 750000,
            'currency' => 'NGN',
            'status' => 'pending',
            'months' => 1,
            'plan_code' => 'starter',
        ]);
        $body = '{"event":"charge.success","data":{"id":99,"reference":"ref_test","amount":750000,"currency":"NGN","status":"success"}}';
        $bad = $this->call('POST', '/billing/webhook/paystack', [], [], [], ['CONTENT_TYPE' => 'application/json', 'HTTP_X_PAYSTACK_SIGNATURE' => 'deadbeef'], $body);
        $bad->assertStatus(401);
        $this->assertSame('pending', $payment->fresh()->status);

        $legacy = hash_hmac('sha512', $body, 'sk_test_example');
        $ok = $this->call('POST', '/billing/webhook/paystack', [], [], [], ['CONTENT_TYPE' => 'application/json', 'HTTP_X_PAYSTACK_SIGNATURE' => $legacy], $body);
        $ok->assertOk();
        $this->assertSame('paid', $payment->fresh()->status);
        $this->assertSame('starter', $user->account->fresh()->plan_code);

        $again = $this->call('POST', '/billing/webhook/paystack', [], [], [], ['CONTENT_TYPE' => 'application/json', 'HTTP_X_PAYSTACK_SIGNATURE' => $legacy], $body);
        $again->assertOk();
        $this->assertSame(1, \App\Models\BillingEvent::query()->count());
    }

    public function test_modern_paystack_signature_and_monnify_signature(): void
    {
        $this->fakePayments();
        $user = $this->owner();
        Payment::query()->create([
            'account_id' => $user->account_id,
            'provider' => 'paystack',
            'provider_reference' => 'ref_test',
            'amount_kobo' => 750000,
            'currency' => 'NGN',
            'status' => 'pending',
            'months' => 1,
            'plan_code' => 'starter',
        ]);
        $body = '{"event":"charge.success","data":{"id":99,"reference":"ref_test","amount":750000,"currency":"NGN","status":"success"}}';
        $t = time();
        $sig = hash_hmac('sha512', $t.'.'.$body, 'whsec_test_vector');
        $this->call('POST', '/billing/webhook/paystack', [], [], [], [
            'CONTENT_TYPE' => 'application/json',
            'HTTP_PAYSTACK_SIGNATURE' => "t={$t},v1=k1:{$sig}",
        ], $body)->assertOk();

        $monnifyBody = '{"eventType":"SUCCESSFUL_TRANSACTION","eventData":{"transactionReference":"txn_1","paymentReference":"ref_m","amountPaid":"7500.00","paymentStatus":"PAID"}}';
        Payment::query()->create([
            'account_id' => $user->account_id,
            'provider' => 'monnify',
            'provider_reference' => 'ref_m',
            'amount_kobo' => 750000,
            'currency' => 'NGN',
            'status' => 'pending',
            'months' => 1,
            'plan_code' => 'pro',
        ]);
        $bad = hash_hmac('sha512', $monnifyBody, 'wrong');
        $this->call('POST', '/billing/webhook/monnify', [], [], [], [
            'CONTENT_TYPE' => 'application/json',
            'HTTP_MONNIFY_SIGNATURE' => $bad,
        ], $monnifyBody)->assertStatus(401);
        $good = hash_hmac('sha512', $monnifyBody, 'monnify_test_secret');
        $this->call('POST', '/billing/webhook/monnify', [], [], [], [
            'CONTENT_TYPE' => 'application/json',
            'HTTP_MONNIFY_SIGNATURE' => $good,
        ], $monnifyBody)->assertOk();
        $this->assertSame('paid', Payment::query()->where('provider_reference', 'ref_m')->first()->status);
    }

    public function test_amount_mismatch_is_not_credited_and_provider_stays_on_the_payment(): void
    {
        $this->app->instance(ProviderHttp::class, new class implements ProviderHttp
        {
            public function send(string $method, string $url, array $headers, ?string $body): ProviderResponse
            {
                return new ProviderResponse(200, json_encode([
                    'status' => true,
                    'data' => ['status' => 'success', 'amount' => 100, 'currency' => 'NGN', 'reference' => 'ref_bad'],
                ]));
            }
        });
        $user = $this->owner();
        $payment = Payment::query()->create([
            'account_id' => $user->account_id,
            'provider' => 'paystack',
            'provider_reference' => 'ref_bad',
            'amount_kobo' => 750000,
            'currency' => 'NGN',
            'status' => 'pending',
            'months' => 1,
            'plan_code' => 'starter',
        ]);
        config(['nche.payment_provider' => 'monnify']);
        $body = '{"event":"charge.success","data":{"reference":"ref_bad","amount":100,"currency":"NGN","status":"success"}}';
        $sig = hash_hmac('sha512', $body, 'sk_test_example');
        $this->call('POST', '/billing/webhook/paystack', [], [], [], ['CONTENT_TYPE' => 'application/json', 'HTTP_X_PAYSTACK_SIGNATURE' => $sig], $body)->assertOk();
        $this->assertSame('mismatch', $payment->fresh()->status);
        $this->assertSame('free', $user->account->fresh()->plan_code);
        $this->assertSame('paystack', app(\App\Billing\BillingManager::class)->forPayment($payment->fresh())->name());
        $this->assertSame('monnify', app(\App\Billing\BillingManager::class)->current()->name());
    }

    public function test_reminders_and_expiry(): void
    {
        Mail::fake();
        $user = $this->owner();
        $subscription = Subscription::query()->where('account_id', $user->account_id)->first();
        $subscription->update([
            'plan_code' => 'starter',
            'current_period_end' => now()->addDays(7),
            'grace_until' => now()->addDays(12),
        ]);
        $user->account->update(['plan_code' => 'starter']);
        $this->artisan('billing:remind')->assertOk();
        Mail::assertSent(\App\Mail\BillingReminderMail::class);
        $this->artisan('billing:remind')->assertOk();
        Mail::assertSentCount(1);

        $subscription->update(['grace_until' => now()->subDay(), 'current_period_end' => now()->subDays(6)]);
        $this->artisan('billing:expire')->assertOk();
        $this->assertSame('free', $user->account->fresh()->plan_code);
    }

    public function test_health_and_block_preview_have_no_product_name_in_the_fragment(): void
    {
        $this->get('/health')->assertOk();
        $html = $this->get('/demo/block')->assertOk()->getContent();
        $this->assertStringContainsString('font:inherit', $html);
        $this->assertStringContainsString('Iroko Review', $html);
        $this->assertDoesNotMatchRegularExpression('/nche/i', explode('<main>', $html)[1] ?? $html);
    }

    public function test_totp_accepts_the_current_code(): void
    {
        $secret = Totp::secret();
        $this->assertTrue(Totp::verify($secret, Totp::code($secret)));
        $this->assertFalse(Totp::verify($secret, '000000'));
    }

    private function owner(): User
    {
        $account = Account::query()->create(['name' => 'Ada Labs', 'plan_code' => 'free', 'status' => 'active']);
        Subscription::query()->create(['account_id' => $account->id, 'plan_code' => 'free', 'status' => 'active']);
        $secret = Totp::secret();

        return User::query()->create([
            'account_id' => $account->id,
            'name' => 'Ada',
            'email' => 'ada'.random_int(1, 99999).'@example.test',
            'password' => 'correct-horse',
            'role' => 'owner',
            'email_verified_at' => now(),
            'totp_secret_enc' => Crypto::encrypt($secret, 'totp'),
            'totp_confirmed_at' => now(),
        ]);
    }

    private function fakePayments(): void
    {
        $this->app->instance(ProviderHttp::class, new class implements ProviderHttp
        {
            public function send(string $method, string $url, array $headers, ?string $body): ProviderResponse
            {
                if (str_contains($url, 'monnify') || str_contains($url, 'sandbox.example.test')) {
                    if (str_contains($url, 'query')) {
                        return new ProviderResponse(200, json_encode([
                            'requestSuccessful' => true,
                            'responseBody' => ['paymentStatus' => 'PAID', 'amountPaid' => '7500.00', 'currency' => 'NGN', 'paymentReference' => 'ref_m'],
                        ]));
                    }

                    return new ProviderResponse(200, json_encode(['responseBody' => ['accessToken' => 'token']]));
                }

                return new ProviderResponse(200, json_encode([
                    'status' => true,
                    'data' => ['status' => 'success', 'amount' => 750000, 'currency' => 'NGN', 'reference' => 'ref_test'],
                ]));
            }
        });
    }
}
