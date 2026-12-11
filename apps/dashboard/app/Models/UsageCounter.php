<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class UsageCounter extends Model
{
    public $incrementing = false;

    public $timestamps = false;

    protected $primaryKey = null;

    protected $fillable = [
        'site_id', 'period', 'decisions', 'captcha_solves', 'face_checks', 'bytes_proxied',
        'notified_80_at', 'notified_100_at',
    ];

    protected function casts(): array
    {
        return [
            'notified_80_at' => 'datetime',
            'notified_100_at' => 'datetime',
        ];
    }
}
