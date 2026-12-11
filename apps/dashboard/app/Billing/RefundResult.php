<?php

namespace App\Billing;

class RefundResult
{
    public function __construct(public bool $ok, public string $message)
    {
    }
}
