<?php

namespace App\Console\Commands;

use App\Support\HostnameVerifier;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;

/** Re-checks TXT records. Three failed checks in a row unverify a hostname, so the edge stops issuing certificates for it. */
class HostnamesRecheckCommand extends Command
{
    protected $signature = 'nche:hostnames-recheck';

    protected $description = 'Re-verify proxy hostnames by TXT record';

    public function handle(HostnameVerifier $verifier): int
    {
        $count = 0;
        DB::table('site_hostnames')->where('active', true)->orderBy('id')->each(function ($row) use ($verifier, &$count) {
            $verifier->check($row);
            $count++;
        });
        $this->info("Checked {$count} hostnames.");

        return self::SUCCESS;
    }
}
