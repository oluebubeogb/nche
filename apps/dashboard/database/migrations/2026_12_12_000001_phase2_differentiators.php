<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('sites', function (Blueprint $table) {
            $table->string('panic_mode')->default('block');
            $table->unsignedInteger('grant_epoch')->default(1);
            $table->unsignedInteger('grant_ttl_s')->default(43200);
            $table->string('timezone')->default('Africa/Lagos');
            $table->string('default_locale', 12)->default('en');
            $table->string('decoy_kind')->nullable();
            $table->text('decoy_html')->nullable();
            $table->string('decoy_origin_path')->nullable();
            $table->string('decoy_title')->nullable();
            $table->timestamp('decoy_ack_at')->nullable();
            $table->json('captcha_settings')->nullable();
            $table->json('alert_settings')->nullable();
        });

        Schema::create('lock_configs', function (Blueprint $table) {
            $table->string('id')->primary();
            $table->string('site_id')->index();
            $table->string('rule_id')->nullable()->index();
            $table->string('scope')->default('site');
            $table->unsignedSmallInteger('window_seconds')->default(120);
            $table->unsignedTinyInteger('min_boxes')->default(2);
            $table->unsignedTinyInteger('max_failures')->default(4);
            $table->json('lock_steps');
            $table->text('duress_hash')->nullable();
            $table->unsignedInteger('grant_ttl_s')->default(43200);
            $table->boolean('enabled')->default(true);
            $table->timestamps();
        });

        Schema::create('lock_keys', function (Blueprint $table) {
            $table->string('id')->primary();
            $table->string('lock_config_id')->index();
            $table->unsignedTinyInteger('position');
            $table->string('owner_label')->nullable();
            $table->text('secret_enc');
            $table->bigInteger('last_used_step')->default(0);
            $table->boolean('active')->default(true);
            $table->timestamp('enrolled_at')->nullable();
            $table->timestamps();
        });

        Schema::create('lock_state', function (Blueprint $table) {
            $table->string('site_id');
            $table->string('subject_hash', 64);
            $table->unsignedInteger('failures')->default(0);
            $table->unsignedInteger('lock_level')->default(0);
            $table->bigInteger('locked_until')->default(0);
            $table->bigInteger('updated_ms')->default(0);
            $table->timestamp('updated_at')->nullable();
            $table->primary(['site_id', 'subject_hash']);
        });

        Schema::create('recovery_codes', function (Blueprint $table) {
            $table->string('id')->primary();
            $table->string('lock_config_id')->index();
            $table->string('key_id')->index();
            $table->string('code_hash', 64);
            $table->timestamp('used_at')->nullable();
            $table->timestamp('created_at')->nullable();
        });

        Schema::create('access_links', function (Blueprint $table) {
            $table->string('id')->primary();
            $table->string('site_id')->index();
            $table->string('label')->nullable();
            $table->string('scope')->default('site');
            $table->string('token_hash', 64)->unique();
            $table->unsignedInteger('max_uses')->default(1);
            $table->unsignedInteger('uses')->default(0);
            $table->timestamp('expires_at');
            $table->string('created_by')->nullable();
            $table->timestamps();
        });

        Schema::create('trusted_devices', function (Blueprint $table) {
            $table->string('id')->primary();
            $table->string('site_id')->index();
            $table->string('device_hash', 64);
            $table->string('label')->nullable();
            $table->string('status')->default('pending');
            $table->string('source')->nullable();
            $table->timestamp('approved_at')->nullable();
            $table->timestamp('last_seen_at')->nullable();
            $table->timestamps();
            $table->unique(['site_id', 'device_hash']);
        });

        Schema::create('alert_outbox', function (Blueprint $table) {
            $table->string('id')->primary();
            $table->string('site_id')->nullable()->index();
            $table->string('kind');
            $table->string('summary');
            $table->json('meta')->nullable();
            $table->string('status')->default('pending');
            $table->timestamp('created_at')->nullable();
            $table->timestamp('sent_at')->nullable();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('alert_outbox');
        Schema::dropIfExists('trusted_devices');
        Schema::dropIfExists('access_links');
        Schema::dropIfExists('recovery_codes');
        Schema::dropIfExists('lock_state');
        Schema::dropIfExists('lock_keys');
        Schema::dropIfExists('lock_configs');
        Schema::table('sites', function (Blueprint $table) {
            $table->dropColumn(['panic_mode', 'grant_epoch', 'grant_ttl_s', 'timezone', 'default_locale', 'decoy_kind', 'decoy_html', 'decoy_origin_path', 'decoy_title', 'decoy_ack_at', 'captcha_settings', 'alert_settings']);
        });
    }
};
