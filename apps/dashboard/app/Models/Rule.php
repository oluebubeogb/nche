<?php

namespace App\Models;

use App\Models\Concerns\HasPrefixedId;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class Rule extends Model
{
    use HasPrefixedId;

    protected $fillable = ['site_id', 'name', 'type', 'scope', 'action', 'config', 'priority', 'enabled'];

    protected function casts(): array
    {
        return [
            'config' => 'array',
            'enabled' => 'boolean',
        ];
    }

    public function site(): BelongsTo
    {
        return $this->belongsTo(Site::class);
    }

    protected function idPrefix(): string
    {
        return 'rul';
    }
}
