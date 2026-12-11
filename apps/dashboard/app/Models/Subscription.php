<?php

namespace App\Models;

use App\Models\Concerns\HasPrefixedId;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class Subscription extends Model
{
    use HasPrefixedId;

    protected $fillable = [
        'account_id', 'plan_code', 'status', 'current_period_end', 'grace_until',
        'reminder_7_at', 'reminder_3_at', 'reminder_1_at',
    ];

    protected function casts(): array
    {
        return [
            'current_period_end' => 'datetime',
            'grace_until' => 'datetime',
            'reminder_7_at' => 'datetime',
            'reminder_3_at' => 'datetime',
            'reminder_1_at' => 'datetime',
        ];
    }

    public function account(): BelongsTo
    {
        return $this->belongsTo(Account::class);
    }

    protected function idPrefix(): string
    {
        return 'sub';
    }
}
