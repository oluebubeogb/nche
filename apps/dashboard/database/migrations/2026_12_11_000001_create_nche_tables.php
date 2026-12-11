<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('accounts', function (Blueprint $table) {
            $table->string('id')->primary();
            $table->string('name');
            $table->string('status')->default('active');
            $table->string('plan_code')->default('free');
            $table->timestamps();
        });

        Schema::create('users', function (Blueprint $table) {
            $table->string('id')->primary();
            $table->string('account_id')->index();
            $table->string('name');
            $table->string('email')->unique();
            $table->timestamp('email_verified_at')->nullable();
            $table->string('password');
            $table->string('role')->default('owner');
            $table->text('totp_secret_enc')->nullable();
            $table->timestamp('totp_confirmed_at')->nullable();
            $table->json('recovery_codes')->nullable();
            $table->rememberToken();
            $table->timestamps();
        });

        Schema::create('plans', function (Blueprint $table) {
            $table->string('code')->primary();
            $table->string('name');
            $table->unsignedInteger('price_kobo_monthly')->default(0);
            $table->json('limits');
            $table->boolean('checkout_enabled')->default(false);
            $table->timestamps();
        });

        Schema::create('subscriptions', function (Blueprint $table) {
            $table->string('id')->primary();
            $table->string('account_id')->unique();
            $table->string('plan_code');
            $table->string('status')->default('active');
            $table->timestamp('current_period_end')->nullable();
            $table->timestamp('grace_until')->nullable();
            $table->timestamp('reminder_7_at')->nullable();
            $table->timestamp('reminder_3_at')->nullable();
            $table->timestamp('reminder_1_at')->nullable();
            $table->timestamps();
        });

        Schema::create('payments', function (Blueprint $table) {
            $table->string('id')->primary();
            $table->string('account_id')->index();
            $table->string('provider');
            $table->string('provider_reference');
            $table->unsignedInteger('amount_kobo');
            $table->string('currency', 3)->default('NGN');
            $table->string('status')->default('pending');
            $table->unsignedTinyInteger('months');
            $table->string('plan_code');
            $table->timestamp('paid_at')->nullable();
            $table->json('raw')->nullable();
            $table->timestamps();
            $table->unique(['provider', 'provider_reference']);
        });

        Schema::create('billing_events', function (Blueprint $table) {
            $table->string('id')->primary();
            $table->string('provider');
            $table->string('event_id');
            $table->string('type')->nullable();
            $table->timestamp('received_at');
            $table->timestamp('processed_at')->nullable();
            $table->string('status')->default('received');
            $table->json('payload');
            $table->unique(['provider', 'event_id']);
        });

        Schema::create('sites', function (Blueprint $table) {
            $table->string('id')->primary();
            $table->string('account_id')->index();
            $table->string('name');
            $table->string('mode')->default('middleware');
            $table->string('origin_url')->nullable();
            $table->string('fail_mode')->default('open');
            $table->timestamp('panic_locked_at')->nullable();
            $table->unsignedInteger('config_version')->default(1);
            $table->string('ui_prefix')->default('_s');
            $table->string('cookie_name')->default('wk');
            $table->string('class_prefix')->default('x');
            $table->unsignedInteger('decision_timeout_ms')->default(300);
            $table->json('theme')->nullable();
            $table->json('ui_classes')->nullable();
            $table->string('shell_mode')->nullable();
            $table->string('shell_ref')->nullable();
            $table->string('status')->default('active');
            $table->timestamps();
        });

        Schema::create('site_hostnames', function (Blueprint $table) {
            $table->string('id')->primary();
            $table->string('site_id')->index();
            $table->string('hostname')->unique();
            $table->string('verify_token')->nullable();
            $table->timestamp('verified_at')->nullable();
            $table->string('tls_status')->nullable();
            $table->timestamps();
        });

        Schema::create('api_keys', function (Blueprint $table) {
            $table->string('id')->primary();
            $table->string('site_id')->index();
            $table->string('key_id')->unique();
            $table->string('kind');
            $table->text('secret_enc');
            $table->string('secret_hash', 64)->index();
            $table->timestamp('last_used_at')->nullable();
            $table->timestamp('revoked_at')->nullable();
            $table->timestamps();
        });

        Schema::create('site_messages', function (Blueprint $table) {
            $table->string('id')->primary();
            $table->string('site_id');
            $table->string('locale', 12);
            $table->string('key');
            $table->text('value');
            $table->unique(['site_id', 'locale', 'key']);
        });

        Schema::create('lists', function (Blueprint $table) {
            $table->string('id')->primary();
            $table->string('site_id')->index();
            $table->string('name');
            $table->string('kind');
            $table->timestamps();
        });

        Schema::create('list_entries', function (Blueprint $table) {
            $table->string('id')->primary();
            $table->string('list_id')->index();
            $table->string('kind');
            $table->string('value');
            $table->timestamp('created_at')->nullable();
        });

        Schema::create('rules', function (Blueprint $table) {
            $table->string('id')->primary();
            $table->string('site_id')->index();
            $table->string('name');
            $table->string('type');
            $table->string('scope')->default('site');
            $table->string('action')->default('block');
            $table->json('config');
            $table->integer('priority')->default(100);
            $table->boolean('enabled')->default(true);
            $table->timestamps();
        });

        Schema::create('bot_signatures', function (Blueprint $table) {
            $table->string('id')->primary();
            $table->string('name');
            $table->string('category');
            $table->string('ua_pattern');
            $table->json('ip_ranges')->nullable();
            $table->string('verify_method')->default('none');
            $table->timestamps();
        });

        Schema::create('usage_counters', function (Blueprint $table) {
            $table->string('site_id');
            $table->string('period', 7);
            $table->unsignedBigInteger('decisions')->default(0);
            $table->unsignedBigInteger('captcha_solves')->default(0);
            $table->unsignedBigInteger('face_checks')->default(0);
            $table->unsignedBigInteger('bytes_proxied')->default(0);
            $table->timestamp('notified_80_at')->nullable();
            $table->timestamp('notified_100_at')->nullable();
            $table->primary(['site_id', 'period']);
        });

        Schema::create('event_rollups', function (Blueprint $table) {
            $table->string('site_id');
            $table->timestamp('minute');
            $table->unsignedInteger('allowed')->default(0);
            $table->unsignedInteger('blocked')->default(0);
            $table->unsignedInteger('throttled')->default(0);
            $table->unsignedInteger('challenged')->default(0);
            $table->primary(['site_id', 'minute']);
        });

        Schema::create('alert_channels', function (Blueprint $table) {
            $table->string('id')->primary();
            $table->string('account_id')->index();
            $table->string('site_id')->nullable();
            $table->string('channel');
            $table->string('target');
            $table->json('rules')->nullable();
            $table->boolean('enabled')->default(true);
            $table->timestamps();
        });

        Schema::create('alert_log', function (Blueprint $table) {
            $table->string('id')->primary();
            $table->string('channel_id')->nullable();
            $table->string('site_id')->nullable();
            $table->timestamp('sent_at');
            $table->string('status');
            $table->string('summary');
        });

        Schema::create('audit_log', function (Blueprint $table) {
            $table->string('id')->primary();
            $table->string('account_id')->index();
            $table->string('user_id')->nullable();
            $table->string('action');
            $table->string('target')->nullable();
            $table->string('ip_trunc', 64)->nullable();
            $table->timestamp('ts');
            $table->json('meta')->nullable();
        });

        if (Schema::getConnection()->getDriverName() === 'pgsql') {
            DB::statement("create table events (
                id varchar(40) not null,
                site_id varchar(40) not null,
                ts timestamptz not null,
                kind varchar(32) not null,
                decision varchar(32) not null,
                reason varchar(64) null,
                rule_id varchar(40) null,
                path varchar(512) not null,
                ip_trunc varchar(64) null,
                ip_hmac varchar(64) null,
                ip_full varchar(80) null,
                country varchar(2) null,
                ua_class varchar(64) null,
                latency_ms integer not null default 0,
                request_id varchar(40) null,
                primary key (id, ts)
            ) partition by range (ts)");
            DB::statement('create table events_default partition of events default');
            DB::statement('create index events_site_ts on events (site_id, ts desc)');
        } else {
            Schema::create('events', function (Blueprint $table) {
                $table->string('id')->primary();
                $table->string('site_id')->index();
                $table->timestamp('ts')->index();
                $table->string('kind');
                $table->string('decision');
                $table->string('reason')->nullable();
                $table->string('rule_id')->nullable();
                $table->string('path');
                $table->string('ip_trunc')->nullable();
                $table->string('ip_hmac')->nullable();
                $table->string('ip_full')->nullable();
                $table->string('country', 2)->nullable();
                $table->string('ua_class')->nullable();
                $table->unsignedInteger('latency_ms')->default(0);
                $table->string('request_id')->nullable();
            });
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('events');
        Schema::dropIfExists('audit_log');
        Schema::dropIfExists('alert_log');
        Schema::dropIfExists('alert_channels');
        Schema::dropIfExists('event_rollups');
        Schema::dropIfExists('usage_counters');
        Schema::dropIfExists('bot_signatures');
        Schema::dropIfExists('rules');
        Schema::dropIfExists('list_entries');
        Schema::dropIfExists('lists');
        Schema::dropIfExists('site_messages');
        Schema::dropIfExists('api_keys');
        Schema::dropIfExists('site_hostnames');
        Schema::dropIfExists('sites');
        Schema::dropIfExists('billing_events');
        Schema::dropIfExists('payments');
        Schema::dropIfExists('subscriptions');
        Schema::dropIfExists('plans');
        Schema::dropIfExists('users');
        Schema::dropIfExists('accounts');
    }
};
