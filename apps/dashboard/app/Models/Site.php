<?php

namespace App\Models;

use App\Models\Concerns\HasPrefixedId;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class Site extends Model
{
    use HasPrefixedId;

    protected $fillable = [
        'account_id', 'name', 'mode', 'origin_url', 'fail_mode', 'panic_locked_at', 'config_version',
        'ui_prefix', 'cookie_name', 'class_prefix', 'decision_timeout_ms', 'theme', 'ui_classes',
        'shell_mode', 'shell_ref', 'status',
    ];

    protected function casts(): array
    {
        return [
            'panic_locked_at' => 'datetime',
            'theme' => 'array',
            'ui_classes' => 'array',
            'alert_settings' => 'array',
            'captcha_settings' => 'array',
            'decoy_ack_at' => 'datetime',
            'cache_enabled' => 'boolean',
        ];
    }

    public function account(): BelongsTo
    {
        return $this->belongsTo(Account::class);
    }

    public function rules(): HasMany
    {
        return $this->hasMany(Rule::class);
    }

    public function keys(): HasMany
    {
        return $this->hasMany(ApiKey::class);
    }

    public function messages(): HasMany
    {
        return $this->hasMany(SiteMessage::class);
    }

    protected function idPrefix(): string
    {
        return 'site';
    }
}
