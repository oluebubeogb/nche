<?php

namespace App\Support;

use App\Models\Site;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Redis;

class SitePublisher
{
    public static function bump(Site $site): void
    {
        $site->increment('config_version');
        $site->refresh();
        if (app()->environment('testing')) {
            return;
        }
        try {
            Redis::connection()->publish('config:changed:'.$site->id, (string) $site->config_version);
        } catch (\Throwable $e) {
            Log::warning('config publish failed', ['site_id' => $site->id]);
        }
    }

    public static function bumpAccount(string $accountId): void
    {
        Site::query()->where('account_id', $accountId)->each(function (Site $site): void {
            self::bump($site);
        });
    }
}
