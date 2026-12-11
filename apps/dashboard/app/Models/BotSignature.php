<?php

namespace App\Models;

use App\Models\Concerns\HasPrefixedId;
use Illuminate\Database\Eloquent\Model;

class BotSignature extends Model
{
    use HasPrefixedId;

    protected $fillable = ['name', 'category', 'ua_pattern', 'ip_ranges', 'verify_method'];

    protected function casts(): array
    {
        return ['ip_ranges' => 'array'];
    }

    protected function idPrefix(): string
    {
        return 'bot';
    }
}
