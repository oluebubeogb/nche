<?php

namespace App\Billing;

use App\Models\Plan;

class Money
{
    public static function priceKobo(Plan $plan, int $months): int
    {
        if (! in_array($months, [1, 3, 12], true)) {
            throw new \InvalidArgumentException('Choose 1, 3, or 12 months.');
        }

        return $months === 12 ? $plan->price_kobo_monthly * 10 : $plan->price_kobo_monthly * $months;
    }

    public static function nairaToKobo(string|int|float $amount): int
    {
        $raw = is_string($amount) ? trim($amount) : number_format((float) $amount, 2, '.', '');
        if (! preg_match('/^(-?\d+)(?:\.(\d{1,2}))?$/', $raw, $matches)) {
            throw new \InvalidArgumentException('Amount is not a naira value.');
        }
        $fraction = str_pad($matches[2] ?? '0', 2, '0');

        return ((int) $matches[1]) * 100 + (int) $fraction;
    }

    public static function formatNaira(int $kobo): string
    {
        return '₦'.number_format($kobo / 100, 0);
    }
}
