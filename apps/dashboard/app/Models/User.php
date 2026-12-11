<?php

namespace App\Models;

use App\Models\Concerns\HasPrefixedId;
use Database\Factories\UserFactory;
use Illuminate\Contracts\Auth\MustVerifyEmail;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Foundation\Auth\User as Authenticatable;
use Illuminate\Notifications\Notifiable;

class User extends Authenticatable implements MustVerifyEmail
{
    /** @use HasFactory<UserFactory> */
    use HasFactory, HasPrefixedId, Notifiable;

    protected $fillable = [
        'account_id', 'name', 'email', 'password', 'role', 'email_verified_at', 'totp_secret_enc', 'totp_confirmed_at', 'recovery_codes',
    ];

    protected $hidden = ['password', 'remember_token', 'totp_secret_enc', 'recovery_codes'];

    protected function casts(): array
    {
        return [
            'email_verified_at' => 'datetime',
            'totp_confirmed_at' => 'datetime',
            'password' => 'hashed',
            'recovery_codes' => 'array',
        ];
    }

    public function account(): BelongsTo
    {
        return $this->belongsTo(Account::class);
    }

    public function requiresTwoFactor(): bool
    {
        return in_array($this->role, ['owner', 'admin'], true);
    }

    protected function idPrefix(): string
    {
        return 'usr';
    }
}
