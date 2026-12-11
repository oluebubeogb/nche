<?php

namespace App\Support;

use Illuminate\Support\Facades\DB;

class HostnameVerifier
{
    public const PREFIX = '_wk-verify';

    public function __construct(private TxtResolver $resolver)
    {
    }

    public static function recordName(string $hostname): string
    {
        return self::PREFIX.'.'.$hostname;
    }

    public static function recordValue(string $token): string
    {
        return 'wk-verify='.$token;
    }

    /** Checks the TXT record for one hostname row and updates it. Returns true when verified. */
    public function check(object $row): bool
    {
        $want = self::recordValue((string) $row->verify_token);
        $found = in_array($want, array_map('trim', $this->resolver->txt(self::recordName((string) $row->hostname))), true);
        $failures = $found ? 0 : ((int) ($row->check_failures ?? 0)) + 1;
        DB::table('site_hostnames')->where('id', $row->id)->update([
            'verified_at' => $found ? ($row->verified_at ?? now()) : ($failures >= 3 ? null : $row->verified_at),
            'last_checked_at' => now(),
            'check_failures' => $failures,
            'updated_at' => now(),
        ]);

        return $found;
    }
}
