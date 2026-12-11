<?php

namespace Nche\Guard;

class CircuitBreaker
{
    private int $failures = 0;

    private int $openedAt = 0;

    public function __construct(private int $threshold = 5, private int $cooldownMs = 15000)
    {
    }

    public function isOpen(?int $now = null): bool
    {
        $now ??= (int) (microtime(true) * 1000);
        if ($this->openedAt === 0) {
            return false;
        }
        if ($now - $this->openedAt >= $this->cooldownMs) {
            $this->openedAt = 0;
            $this->failures = 0;

            return false;
        }

        return true;
    }

    public function success(): void
    {
        $this->failures = 0;
        $this->openedAt = 0;
    }

    public function failure(?int $now = null): void
    {
        $this->failures++;
        if ($this->failures >= $this->threshold) {
            $this->openedAt = $now ?? (int) (microtime(true) * 1000);
        }
    }
}
