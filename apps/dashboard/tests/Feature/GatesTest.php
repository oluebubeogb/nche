<?php

namespace Tests\Feature;

use App\Http\Controllers\GateController;
use App\Mail\SecurityAlertMail;
use App\Models\Account;
use App\Models\Site;
use App\Models\Subscription;
use App\Models\User;
use App\Support\Alerts\StubWhatsApp;
use App\Support\Alerts\WhatsAppProvider;
use App\Support\Crypto;
use App\Support\DecoyPolicy;
use App\Support\Totp;
use App\Support\TxtResolver;
use Database\Seeders\DatabaseSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Mail;
use Tests\TestCase;

class GatesTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(DatabaseSeeder::class);
    }

    public function test_free_plan_cannot_use_paid_gates(): void
    {
        [$user, $site] = $this->siteOn('free');
        $this->as($user)->post("/app/sites/{$site->id}/links", ['scope' => 'site', 'max_uses' => 1, 'hours' => 1])->assertForbidden();
        $this->as($user)->post("/app/sites/{$site->id}/locks", ['scope' => '/admin/*', 'boxes' => 2, 'window_seconds' => 120])->assertForbidden();
        $this->as($user)->post("/app/sites/{$site->id}/face/invites", ['display_name' => 'Ada'])->assertForbidden();
        $this->as($user)->post("/app/sites/{$site->id}/hostnames", ['hostname' => 'shop.example.com'])->assertForbidden();
        // Captcha is on every plan.
        $this->as($user)->post("/app/sites/{$site->id}/gate-rules", ['type' => 'captcha', 'scope' => '/login'])->assertRedirect();
        $this->assertDatabaseHas('rules', ['site_id' => $site->id, 'type' => 'captcha']);
    }

    public function test_decoy_validator_rejects_forms_scripts_and_bank_imitation(): void
    {
        $this->assertNotEmpty(DecoyPolicy::problems('<form><input type="password"></form>'));
        $this->assertNotEmpty(DecoyPolicy::problems('<p>Welcome to GTBank online</p>'));
        $this->assertNotEmpty(DecoyPolicy::problems('<p onclick="x()">hi</p>'));
        $this->assertNotEmpty(DecoyPolicy::problems('<h1>Please sign in</h1>'));
        $this->assertSame([], DecoyPolicy::problems('<h1>Under maintenance</h1><p>We will be back shortly.</p>'));

        [$user, $site] = $this->siteOn('starter');
        $this->as($user)->put("/app/sites/{$site->id}/decoy", ['kind' => 'html', 'html' => '<h1>Maintenance</h1>'])->assertSessionHasErrors('acknowledge');
        $this->as($user)->put("/app/sites/{$site->id}/decoy", ['kind' => 'html', 'html' => '<script>alert(1)</script>', 'acknowledge' => true])->assertSessionHasErrors('html');
        $this->as($user)->put("/app/sites/{$site->id}/decoy", ['kind' => 'html', 'html' => '<h1>Maintenance</h1><p>Back soon.</p>', 'acknowledge' => true])->assertSessionHasNoErrors();
        $site->refresh();
        $this->assertSame('html', $site->decoy_kind);
        $this->assertNotNull($site->decoy_ack_at);
    }

    public function test_one_time_link_stores_only_a_hash(): void
    {
        [$user, $site] = $this->siteOn('starter');
        $response = $this->as($user)->post("/app/sites/{$site->id}/links", ['label' => 'Auditor', 'scope' => '/reports/*', 'max_uses' => 2, 'hours' => 24]);
        $link = (string) $response->getSession()->get('link');
        $this->assertStringStartsWith('/reports?k=', $link);
        $token = substr($link, strpos($link, '=') + 1);
        $row = DB::table('access_links')->where('site_id', $site->id)->first();
        $this->assertSame(hash('sha256', $token), $row->token_hash);
        $this->assertStringNotContainsString($token, json_encode($row));
    }

    public function test_lock_enrolment_encrypts_secrets_and_hashes_recovery_codes(): void
    {
        [$user, $site] = $this->siteOn('pro');
        $response = $this->as($user)->post("/app/sites/{$site->id}/locks", ['scope' => '/admin/*', 'boxes' => 2, 'labels' => ['CEO', 'CTO'], 'window_seconds' => 120, 'duress' => 'help-me-now']);
        $response->assertSessionHasNoErrors();
        $enrol = $response->getSession()->get('enrol');
        $this->assertCount(2, $enrol);
        $this->assertStringStartsWith('otpauth://totp/', $enrol[0]['uri']);
        $this->assertStringNotContainsStringIgnoringCase('nche', $enrol[0]['uri']);
        $key = DB::table('lock_keys')->where('position', 1)->first();
        $this->assertSame($enrol[0]['secret'], Crypto::decrypt($key->secret_enc, 'lock_totp'));
        $code = $enrol[0]['recovery'][0];
        $this->assertTrue(DB::table('recovery_codes')->where('code_hash', hash('sha256', 'recovery:'.str_replace('-', '', $code)))->exists());
        $config = DB::table('lock_configs')->first();
        $this->assertStringStartsWith('$argon2id$', $config->duress_hash);
        $this->assertTrue(password_verify('help-me-now', $config->duress_hash));
        $this->assertDatabaseHas('rules', ['id' => $config->rule_id, 'type' => 'lock']);

        // Re-enrol replaces the key and burns its unused recovery codes.
        $this->as($user)->post("/app/sites/{$site->id}/lock-keys/{$key->id}/reenrol")->assertSessionHas('enrol');
        $this->assertFalse((bool) DB::table('lock_keys')->where('id', $key->id)->value('active'));
        $this->assertSame(0, DB::table('recovery_codes')->where('key_id', $key->id)->whereNull('used_at')->count());

        // The site page renders the QR and never the stored secret.
        $page = $this->as($user)->get("/app/sites/{$site->id}");
        $page->assertOk();
        $this->assertStringNotContainsString($key->secret_enc, $page->getContent());

        $this->as($user)->delete("/app/sites/{$site->id}/locks/{$config->id}")->assertRedirect();
        $this->assertSame(0, DB::table('lock_keys')->count());
        $this->assertDatabaseMissing('rules', ['id' => $config->rule_id]);
    }

    public function test_elite_needs_three_lock_boxes(): void
    {
        [$user, $site] = $this->siteOn('elite');
        $this->as($user)->post("/app/sites/{$site->id}/locks", ['scope' => 'site', 'boxes' => 2, 'window_seconds' => 120])->assertSessionHasErrors('boxes');
        $this->as($user)->post("/app/sites/{$site->id}/locks", ['scope' => 'site', 'boxes' => 3, 'window_seconds' => 120])->assertSessionHasNoErrors();
    }

    public function test_recovery_hash_matches_the_engine_format(): void
    {
        $this->assertSame(hash('sha256', 'recovery:ABCDEF123456'), GateController::recoveryHash('abcdef-123456'));
    }

    public function test_face_invite_delete_and_export(): void
    {
        [$user, $site] = $this->siteOn('elite');
        $invite = (string) $this->as($user)->post("/app/sites/{$site->id}/face/invites", ['display_name' => 'Chidi'])->getSession()->get('invite');
        $this->assertStringStartsWith('/_s/e?i=', $invite);
        $subject = DB::table('face_subjects')->first();
        DB::table('face_templates')->insert(['id' => 'ftp_1', 'subject_id' => $subject->id, 'provider' => 'deepface_dev', 'model' => 'Facenet512', 'embedding_enc' => 'v1.x', 'dims' => 512, 'created_at' => now()]);
        $export = $this->as($user)->get("/app/sites/{$site->id}/face/{$subject->id}/export");
        $export->assertOk()->assertJsonPath('subject.display_name', 'Chidi');
        $this->assertStringNotContainsString('embedding_enc', $export->getContent());
        $this->as($user)->delete("/app/sites/{$site->id}/face/{$subject->id}")->assertRedirect();
        $this->assertSame(0, DB::table('face_templates')->count());
        $this->assertSame('deleted', DB::table('face_subjects')->value('status'));
    }

    public function test_hostname_txt_verification_uses_the_resolver(): void
    {
        [$user, $site] = $this->siteOn('pro');
        $this->as($user)->post("/app/sites/{$site->id}/hostnames", ['hostname' => 'Shop.Example.com'])->assertSessionHasNoErrors();
        $row = DB::table('site_hostnames')->first();
        $this->assertSame('shop.example.com', $row->hostname);
        $records = [];
        $this->app->instance(TxtResolver::class, new class($records) implements TxtResolver
        {
            public function __construct(public array &$records)
            {
            }

            public function txt(string $name): array
            {
                return $this->records[$name] ?? [];
            }
        });
        $this->as($user)->post("/app/sites/{$site->id}/hostnames/{$row->id}/verify")->assertSessionHas('error');
        $this->assertNull(DB::table('site_hostnames')->value('verified_at'));
        $records['_wk-verify.shop.example.com'] = ['wk-verify='.$row->verify_token];
        $this->as($user)->post("/app/sites/{$site->id}/hostnames/{$row->id}/verify")->assertSessionHas('success');
        $this->assertNotNull(DB::table('site_hostnames')->value('verified_at'));
        $this->artisan('nche:hostnames-recheck')->assertSuccessful();
    }

    public function test_panic_bumps_the_grant_epoch_and_queues_an_alert(): void
    {
        [$user, $site] = $this->siteOn('starter');
        $before = (int) $site->fresh()->grant_epoch;
        $this->as($user)->post("/app/sites/{$site->id}/panic", ['mode' => 'decoy'])->assertRedirect();
        $site->refresh();
        $this->assertSame($before + 1, (int) $site->grant_epoch);
        $this->assertSame('decoy', $site->panic_mode);
        $this->assertDatabaseHas('alert_outbox', ['site_id' => $site->id, 'kind' => 'panic']);
    }

    public function test_alerts_command_batches_and_rate_limits(): void
    {
        Mail::fake();
        $stub = new StubWhatsApp;
        $this->app->instance(WhatsAppProvider::class, $stub);
        [$user, $site] = $this->siteOn('pro');
        $this->as($user)->put("/app/sites/{$site->id}/alerts", ['email' => 'ops@example.test', 'whatsapp' => '+2348000000000', 'kinds' => ['lockout', 'new_device']])->assertSessionHasNoErrors();
        foreach (['lockout', 'new_device', 'blocks'] as $kind) {
            DB::table('alert_outbox')->insert(['id' => 'alr_'.$kind, 'site_id' => $site->id, 'kind' => $kind, 'summary' => $kind.' happened', 'status' => 'pending', 'created_at' => now()]);
        }
        $this->artisan('nche:alerts')->assertSuccessful();
        Mail::assertSent(SecurityAlertMail::class, 1);
        $this->assertCount(1, $stub->sent);
        $this->assertSame('muted', DB::table('alert_outbox')->where('id', 'alr_blocks')->value('status'));
        DB::table('alert_outbox')->insert(['id' => 'alr_2', 'site_id' => $site->id, 'kind' => 'lockout', 'summary' => 'again', 'status' => 'pending', 'created_at' => now()]);
        $this->artisan('nche:alerts')->assertSuccessful();
        Mail::assertSent(SecurityAlertMail::class, 1);
        $this->assertSame('pending', DB::table('alert_outbox')->where('id', 'alr_2')->value('status'));
    }

    public function test_time_window_and_audit_export(): void
    {
        [$user, $site] = $this->siteOn('free');
        $this->as($user)->post("/app/sites/{$site->id}/time-windows", ['scope' => '/admin/*', 'days' => [1, 2, 3, 4, 5], 'start' => '08:00', 'end' => '18:00', 'action' => 'block'])->assertSessionHasNoErrors();
        $this->assertDatabaseHas('rules', ['site_id' => $site->id, 'type' => 'time_window']);
        $this->as($user)->get('/app/audit')->assertOk();
        $csv = $this->as($user)->get('/app/audit.csv');
        $csv->assertOk();
        $this->assertStringContainsString('rule.time_window', $csv->streamedContent());
    }

    public function test_other_accounts_cannot_touch_a_site(): void
    {
        [, $site] = $this->siteOn('elite');
        [$intruder] = $this->siteOn('elite');
        $this->as($intruder)->post("/app/sites/{$site->id}/face/invites", ['display_name' => 'X'])->assertNotFound();
    }

    public function test_alert_email_has_the_logo_but_visitor_preview_does_not(): void
    {
        $html = (new SecurityAlertMail('Iroko', [['kind' => 'lockout', 'summary' => 'Device locked', 'at' => 'now']]))->render();
        $this->assertStringContainsString('/brand/icon-512.png', $html);
        $this->get('/demo/block')->assertDontSee('brand/logo', false);
    }

    /** @return array{0: User, 1: Site} */
    private function siteOn(string $plan): array
    {
        $account = Account::query()->create(['name' => 'Labs '.$plan, 'plan_code' => $plan, 'status' => 'active']);
        Subscription::query()->create(['account_id' => $account->id, 'plan_code' => $plan, 'status' => 'active']);
        $user = User::query()->create([
            'account_id' => $account->id, 'name' => 'Ada', 'email' => 'ada'.random_int(1, 999999).'@example.test', 'password' => 'correct-horse',
            'role' => 'owner', 'email_verified_at' => now(), 'totp_secret_enc' => Crypto::encrypt(Totp::secret(), 'totp'), 'totp_confirmed_at' => now(),
        ]);
        $site = Site::query()->create(['account_id' => $account->id, 'name' => 'Iroko', 'fail_mode' => 'open']);

        return [$user, $site];
    }

    private function as(User $user): static
    {
        return $this->actingAs($user)->withSession(['two_factor_passed' => true]);
    }
}
