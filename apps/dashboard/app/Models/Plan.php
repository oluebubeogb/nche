<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class Plan extends Model
{
    protected $primaryKey = 'code';

    public $incrementing = false;

    protected $keyType = 'string';

    protected $fillable = ['code', 'name', 'price_kobo_monthly', 'limits', 'checkout_enabled'];

    protected function casts(): array
    {
        return [
            'limits' => 'array',
            'checkout_enabled' => 'boolean',
        ];
    }
}
