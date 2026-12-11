<?php

namespace App\Support;

use App\Models\AuditLog;
use App\Models\User;

class Audit
{
    public static function write(User $user, string $action, ?string $target = null): void
    {
        $ip = (string) request()->ip();
        $parts = explode('.', $ip);
        AuditLog::query()->create([
            'account_id' => $user->account_id,
            'user_id' => $user->id,
            'action' => $action,
            'target' => $target,
            'ip_trunc' => count($parts) === 4 ? "{$parts[0]}.{$parts[1]}.{$parts[2]}.0" : '',
            'ts' => now(),
        ]);
    }
}
