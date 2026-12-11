<?php

namespace App\Models;

use App\Models\Concerns\HasPrefixedId;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class ApiKey extends Model
{
    use HasPrefixedId;

    protected $fillable = ['site_id', 'key_id', 'kind', 'secret_enc', 'secret_hash', 'last_used_at', 'revoked_at'];

    protected $hidden = ['secret_enc', 'secret_hash'];

    protected function casts(): array
    {
        return [
            'last_used_at' => 'datetime',
            'revoked_at' => 'datetime',
        ];
    }

    public function site(): BelongsTo
    {
        return $this->belongsTo(Site::class);
    }

    protected function idPrefix(): string
    {
        return 'keyrow';
    }
}
