<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class DecisionEvent extends Model
{
    protected $table = 'events';

    public $incrementing = false;

    public $timestamps = false;

    protected $keyType = 'string';

    protected $fillable = [
        'id', 'site_id', 'ts', 'kind', 'decision', 'reason', 'rule_id', 'path',
        'ip_trunc', 'ip_hmac', 'ip_full', 'country', 'ua_class', 'latency_ms', 'request_id',
    ];

    protected function casts(): array
    {
        return ['ts' => 'datetime'];
    }
}
