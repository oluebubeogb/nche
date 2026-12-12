<?php

namespace App\Support;

use Illuminate\Support\Str;

class RecoveryCodes
{
    public const COUNT = 8;

    /** @return list<string> */
    public static function generate(int $count = self::COUNT): array
    {
        return collect(range(1, $count))->map(fn () => Str::lower(Str::random(10)))->all();
    }

    /**
     * Store only SHA-256 hashes, the same way the web setup flow always has.
     *
     * @param  list<string>  $codes
     * @return list<string>
     */
    public static function hash(array $codes): array
    {
        return array_map(fn (string $code) => hash('sha256', $code), $codes);
    }
}
