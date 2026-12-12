<?php

use App\Http\Controllers\AuthController;
use App\Http\Controllers\BillingController;
use App\Http\Controllers\PageController;
use App\Http\Controllers\SiteController;
use App\Http\Controllers\TeamController;
use Illuminate\Support\Facades\Route;

Route::get('/', [PageController::class, 'home'])->name('home');
Route::get('/health', [PageController::class, 'health']);
Route::get('/ready', [PageController::class, 'ready']);
Route::get('/docs/{page?}', [PageController::class, 'docs'])->name('docs');
Route::get('/legal/{page}', [PageController::class, 'legal'])->name('legal');
Route::get('/demo/block', [PageController::class, 'demoBlock'])->name('demo.block');

Route::middleware('guest')->group(function () {
    Route::get('/login', [AuthController::class, 'loginForm'])->name('login');
    Route::post('/login', [AuthController::class, 'login'])->middleware('throttle:10,1');
    Route::get('/register', [AuthController::class, 'registerForm'])->name('register');
    Route::post('/register', [AuthController::class, 'register'])->middleware('throttle:5,1');
    Route::get('/forgot', [AuthController::class, 'forgotForm'])->name('password.request');
    Route::post('/forgot', [AuthController::class, 'forgot'])->name('password.email');
    Route::get('/reset/{token}', [AuthController::class, 'resetForm'])->name('password.reset');
    Route::post('/reset', [AuthController::class, 'reset'])->name('password.update');
});

Route::get('/two-factor', [AuthController::class, 'challengeForm'])->name('two-factor.challenge');
Route::post('/two-factor', [AuthController::class, 'challenge'])->middleware('throttle:8,1');

Route::get('/email/verify/{id}/{hash}', [AuthController::class, 'verify'])->middleware('signed')->name('verification.verify');

Route::middleware('auth')->group(function () {
    Route::post('/logout', [AuthController::class, 'logout'])->name('logout');
    Route::get('/email/verify', [AuthController::class, 'verifyNotice'])->name('verification.notice');
    Route::post('/email/resend', [AuthController::class, 'resend'])->middleware('throttle:6,1')->name('verification.send');
    Route::get('/two-factor/setup', [AuthController::class, 'twoFactorSetup'])->name('two-factor.setup');
    Route::post('/two-factor/setup', [AuthController::class, 'twoFactorConfirm'])->middleware('throttle:8,1');
    Route::get('/two-factor/recovery-codes', [AuthController::class, 'recoveryCodes'])->name('two-factor.recovery');
    Route::post('/two-factor/recovery-codes', [AuthController::class, 'recoveryCodesSaved']);
});

Route::middleware(['auth', 'verified', 'twofactor'])->group(function () {
    Route::get('/app', [PageController::class, 'dashboard'])->name('dashboard');
    Route::get('/app/sites', [SiteController::class, 'index'])->name('sites.index');
    Route::post('/app/sites', [SiteController::class, 'store'])->name('sites.store');
    Route::get('/app/sites/{site}', [SiteController::class, 'show'])->name('sites.show');
    Route::put('/app/sites/{site}', [SiteController::class, 'update'])->name('sites.update');
    Route::post('/app/sites/{site}/keys', [SiteController::class, 'storeKey'])->name('sites.keys.store');
    Route::post('/app/sites/{site}/keys/{apiKey}/revoke', [SiteController::class, 'revokeKey'])->name('sites.keys.revoke');
    Route::post('/app/sites/{site}/keys/{apiKey}/rotate', [SiteController::class, 'rotateKey'])->name('sites.keys.rotate');
    Route::post('/app/sites/{site}/rules', [SiteController::class, 'storeRule'])->name('sites.rules.store');
    Route::patch('/app/sites/{site}/rules/{rule}', [SiteController::class, 'updateRule'])->name('sites.rules.update');
    Route::delete('/app/sites/{site}/rules/{rule}', [SiteController::class, 'destroyRule'])->name('sites.rules.destroy');
    Route::post('/app/sites/{site}/panic', [SiteController::class, 'panic'])->name('sites.panic');
    Route::get('/app/logs', [SiteController::class, 'logs'])->name('logs');
    Route::get('/app/audit', [\App\Http\Controllers\AuditController::class, 'index'])->name('audit');
    Route::get('/app/audit.csv', [\App\Http\Controllers\AuditController::class, 'export'])->name('audit.export');
    Route::controller(\App\Http\Controllers\GateController::class)->prefix('/app/sites/{site}')->group(function () {
        Route::put('/decoy', 'decoy')->name('sites.decoy');
        Route::post('/time-windows', 'timeWindow')->name('sites.time-windows');
        Route::post('/gate-rules', 'gateRule')->name('sites.gate-rules');
        Route::post('/links', 'storeLink')->name('sites.links.store');
        Route::post('/links/{link}/revoke', 'revokeLink')->name('sites.links.revoke');
        Route::patch('/devices/{device}', 'device')->name('sites.devices.update');
        Route::post('/locks', 'storeLock')->name('sites.locks.store');
        Route::post('/locks/{lock}/duress', 'duress')->name('sites.locks.duress');
        Route::delete('/locks/{lock}', 'destroyLock')->name('sites.locks.destroy');
        Route::post('/lock-keys/{key}/reenrol', 'reenrolKey')->name('sites.lock-keys.reenrol');
        Route::post('/face/rules', 'faceRule')->name('sites.face.rule');
        Route::post('/face/invites', 'inviteFace')->name('sites.face.invite');
        Route::delete('/face/{subject}', 'deleteFace')->name('sites.face.delete');
        Route::get('/face/{subject}/export', 'exportFace')->name('sites.face.export');
        Route::put('/proxy', 'proxy')->name('sites.proxy');
        Route::post('/hostnames', 'storeHostname')->name('sites.hostnames.store');
        Route::post('/hostnames/{hostname}/verify', 'verifyHostname')->name('sites.hostnames.verify');
        Route::delete('/hostnames/{hostname}', 'destroyHostname')->name('sites.hostnames.destroy');
        Route::put('/alerts', 'alerts')->name('sites.alerts');
    });
    Route::get('/app/billing', [BillingController::class, 'index'])->name('billing');
    Route::post('/app/billing/checkout', [BillingController::class, 'checkout'])->name('billing.checkout');
    Route::get('/app/team', [TeamController::class, 'index'])->name('team');
    Route::get('/app/security', [\App\Http\Controllers\SecurityController::class, 'show'])->name('security');
    Route::post('/app/security/recovery-codes', [\App\Http\Controllers\SecurityController::class, 'regenerateRecoveryCodes'])->middleware('throttle:8,1')->name('security.recovery-codes');
    Route::post('/app/team', [TeamController::class, 'store'])->name('team.store');
});

Route::post('/billing/webhook/paystack', [BillingController::class, 'paystack']);
Route::post('/billing/webhook/monnify', [BillingController::class, 'monnify']);
