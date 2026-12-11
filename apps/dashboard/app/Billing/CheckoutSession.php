<?php

namespace App\Billing;

class CheckoutSession
{
    public function __construct(public string $redirectUrl, public string $reference)
    {
    }
}
