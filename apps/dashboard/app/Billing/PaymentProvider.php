<?php

namespace App\Billing;

use App\Models\Account;
use App\Models\Payment;
use App\Models\Plan;

interface PaymentProvider
{
    public function name(): string;

    public function startCheckout(Account $account, Plan $plan, int $months, Payment $payment): CheckoutSession;

    public function verifyPayment(string $reference): PaymentResult;

    /** @param array<string, mixed> $headers */
    public function verifyWebhook(string $rawBody, array $headers, ?int $now = null): ?WebhookEvent;

    public function refund(Payment $payment, ?int $amountKobo = null): RefundResult;
}
