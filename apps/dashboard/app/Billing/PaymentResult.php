<?php

namespace App\Billing;

class PaymentResult
{
    public function __construct(
        public bool $paid,
        public int $amountKobo,
        public string $currency,
        public string $reference,
        public array $safe = [],
    ) {
    }
}
