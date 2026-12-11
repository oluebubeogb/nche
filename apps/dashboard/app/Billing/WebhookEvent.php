<?php

namespace App\Billing;

class WebhookEvent
{
    public function __construct(
        public string $eventId,
        public string $type,
        public string $reference,
        public ?int $amountKobo,
        public string $currency,
        public string $status,
    ) {
    }
}
