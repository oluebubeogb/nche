<?php

namespace App\Models;

use App\Models\Concerns\HasPrefixedId;
use Illuminate\Database\Eloquent\Model;

class BillingEvent extends Model
{
    use HasPrefixedId;

    public $timestamps = false;

    protected $fillable = ['provider', 'event_id', 'type', 'received_at', 'processed_at', 'status', 'payload'];

    protected function casts(): array
    {
        return [
            'received_at' => 'datetime',
            'processed_at' => 'datetime',
            'payload' => 'array',
        ];
    }

    protected function idPrefix(): string
    {
        return 'bev';
    }
}
