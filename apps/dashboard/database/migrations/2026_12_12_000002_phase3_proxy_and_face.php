<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('site_hostnames', function (Blueprint $table) {
            $table->boolean('active')->default(true);
            $table->timestamp('last_checked_at')->nullable();
            $table->unsignedSmallInteger('check_failures')->default(0);
        });

        Schema::table('sites', function (Blueprint $table) {
            $table->text('shell_template')->nullable();
            $table->boolean('cache_enabled')->default(false);
        });

        Schema::create('face_subjects', function (Blueprint $table) {
            $table->string('id')->primary();
            $table->string('site_id')->index();
            $table->string('display_name');
            $table->string('contact')->nullable();
            $table->timestamp('consent_at')->nullable();
            $table->string('consent_version')->nullable();
            $table->json('consent_evidence')->nullable();
            $table->string('status')->default('invited');
            $table->timestamp('deleted_at')->nullable();
            $table->timestamps();
        });

        Schema::create('face_templates', function (Blueprint $table) {
            $table->string('id')->primary();
            $table->string('subject_id')->index();
            $table->string('provider');
            $table->string('model');
            $table->string('detector')->nullable();
            $table->text('embedding_enc');
            $table->unsignedSmallInteger('dims');
            $table->timestamp('created_at')->nullable();
        });

        Schema::create('face_invites', function (Blueprint $table) {
            $table->string('id')->primary();
            $table->string('site_id')->index();
            $table->string('subject_id')->index();
            $table->string('token_hash', 64)->unique();
            $table->timestamp('expires_at');
            $table->timestamp('used_at')->nullable();
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('face_invites');
        Schema::dropIfExists('face_templates');
        Schema::dropIfExists('face_subjects');
        Schema::table('sites', function (Blueprint $table) {
            $table->dropColumn(['shell_template', 'cache_enabled']);
        });
        Schema::table('site_hostnames', function (Blueprint $table) {
            $table->dropColumn(['active', 'last_checked_at', 'check_failures']);
        });
    }
};
