<?php

namespace App\Providers;

use App\Billing\BillingManager;
use App\Billing\CurlProviderHttp;
use App\Billing\ProviderHttp;
use App\Console\Commands\BillingExpireCommand;
use App\Console\Commands\BillingRemindCommand;
use App\Console\Commands\EnsurePartitionsCommand;
use App\Console\Commands\ProbeCommand;
use App\Console\Commands\PurgeIpsCommand;
use App\Console\Commands\SyncBotRangesCommand;
use App\Console\Commands\SyncPlansCommand;
use App\Console\Commands\UsageNotifyCommand;
use Illuminate\Support\ServiceProvider;

class AppServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        require_once app_path('Console/ScheduleCommands.php');
        $this->app->bind(ProviderHttp::class, CurlProviderHttp::class);
        $this->app->bind(\App\Support\TxtResolver::class, \App\Support\DnsTxtResolver::class);
        $this->app->bind(\App\Support\Alerts\WhatsAppProvider::class, function ($app) {
            if (config('nche.alerts.whatsapp_provider') === 'meta_cloud') {
                return new \App\Support\Alerts\MetaCloudWhatsApp($app->make(ProviderHttp::class), (string) config('nche.alerts.whatsapp_token'), (string) config('nche.alerts.whatsapp_phone_id'));
            }

            return new \App\Support\Alerts\StubWhatsApp;
        });
        $this->app->singleton(BillingManager::class);
        $this->commands([
            SyncPlansCommand::class,
            BillingRemindCommand::class,
            BillingExpireCommand::class,
            UsageNotifyCommand::class,
            PurgeIpsCommand::class,
            EnsurePartitionsCommand::class,
            SyncBotRangesCommand::class,
            ProbeCommand::class,
        ]);
    }

    public function boot(): void
    {
        //
    }
}
