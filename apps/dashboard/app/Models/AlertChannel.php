<?php

namespace App\Models;

use App\Models\Concerns\HasPrefixedId;
use Illuminate\Database\Eloquent\Model;

class AlertChannel extends Model
{
    use HasPrefixedId;

    protected $fillable = ['account_id', 'site_id', 'channel', 'target', 'rules', 'enabled'];

    protected function casts(): array
    {
        return [
            'rules' => 'array',
            'enabled' => 'boolean',
        ];
    }

    protected function idPrefix(): string
    {
        return 'aln';
    }
}
