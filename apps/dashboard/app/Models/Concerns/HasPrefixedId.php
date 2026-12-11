<?php

namespace App\Models\Concerns;

use Illuminate\Support\Str;

trait HasPrefixedId
{
    public function getIncrementing(): bool
    {
        return false;
    }

    public function getKeyType(): string
    {
        return 'string';
    }

    protected static function bootHasPrefixedId(): void
    {
        static::creating(function ($model): void {
            if (! $model->getKey()) {
                $model->{$model->getKeyName()} = $model->newPrefixedId();
            }
        });
    }

    public function newPrefixedId(): string
    {
        return $this->idPrefix().'_'.Str::ulid();
    }

    protected function idPrefix(): string
    {
        return 'id';
    }
}
