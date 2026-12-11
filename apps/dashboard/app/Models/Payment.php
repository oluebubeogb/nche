<?php

namespace App\Models;

use App\Models\Concerns\HasPrefixedId;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class Payment extends Model
{
    use HasPrefixedId;

    protected $fillable = [
        'account_id', 'provider', 'provider_reference', 'amount_kobo', 'currency',
        'status', 'months', 'plan_code', 'paid_at', 'raw',
    ];

    protected function casts(): array
    {
        return [
            'paid_at' => 'datetime',
            'raw' => 'array',
        ];
    }

    public function account(): BelongsTo
    {
        return $this->belongsTo(Account::class);
    }

    protected function idPrefix(): string
    {
        return 'pay';
    }
}
