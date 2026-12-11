<?php

namespace App\Support;

use App\Models\Plan;
use App\Models\Site;

class Features
{
    /** @return array<string, mixed> */
    public static function forSite(Site $site): array
    {
        $plan = Plan::query()->find($site->account?->plan_code ?? 'free');

        return (array) ($plan->limits ?? []);
    }

    public static function allows(Site $site, string $feature): bool
    {
        return (self::forSite($site)[$feature] ?? false) === true;
    }
}
