<?php

namespace App\Models;

use App\Models\Concerns\HasPrefixedId;
use Illuminate\Database\Eloquent\Model;

class AuditLog extends Model
{
    use HasPrefixedId;

    public $timestamps = false;

    protected $table = 'audit_log';

    protected $fillable = ['account_id', 'user_id', 'action', 'target', 'ip_trunc', 'ts', 'meta'];

    protected function casts(): array
    {
        return [
            'ts' => 'datetime',
            'meta' => 'array',
        ];
    }

    protected function idPrefix(): string
    {
        return 'aud';
    }
}
