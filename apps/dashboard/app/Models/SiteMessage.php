<?php

namespace App\Models;

use App\Models\Concerns\HasPrefixedId;
use Illuminate\Database\Eloquent\Model;

class SiteMessage extends Model
{
    use HasPrefixedId;

    public $timestamps = false;

    protected $fillable = ['site_id', 'locale', 'key', 'value'];

    protected function idPrefix(): string
    {
        return 'msg';
    }
}
